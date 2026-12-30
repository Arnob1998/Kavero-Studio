// @ts-expect-error Native PNG fixture has no declarations.
import { pngFixture } from "../../../../scripts/local-generation/png-fixture.mjs";
vi.mock("@/modules/generation/services/submission-service", () => ({ beginGenerationSubmission: mocks.beginSubmission }));
vi.mock("@/modules/generation/persistence/persist-generated-images", () => ({ persistGeneratedImages: mocks.persist }));
import * as evidence from "@/modules/model-providers/server/operation-evidence";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_IMAGE_GENERATION_MODEL_ALIAS } from "@/modules/model-providers";

const mocks = vi.hoisted(() => ({
  persist: vi.fn(),
  beginSubmission: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  getUserProviderApiKey: vi.fn(),
  getUserProviderCredentials: vi.fn(),
  getGoogleDriveConnection: vi.fn(),
  getGoogleDriveAccessTokenForUser: vi.fn(),
  uploadGoogleDriveFile: vi.fn(),
  deleteGoogleDriveFile: vi.fn(),
  createGoogleDriveFolder: vi.fn(),
  updateGoogleDriveFolder: vi.fn(),
  markGoogleDriveFolderMissing: vi.fn(),
  isGoogleDriveMissingError: vi.fn(),
  createLocalFilesystemStorageBackend: vi.fn(),
  createSupabaseStorageBackend: vi.fn(),
  managedEnsureReady: vi.fn(),
  managedUploadObject: vi.fn(),
  managedDeleteObject: vi.fn(),
  generateContent: vi.fn(),
  googleGenAI: vi.fn(),
}));

vi.mock("@google/genai", () => ({
  ThinkingLevel: { HIGH: "HIGH", MINIMAL: "MINIMAL" },
  GoogleGenAI: mocks.googleGenAI,
}));

vi.mock("@/lib/provider-keys", () => ({
  getUserProviderApiKey: mocks.getUserProviderApiKey,
  getUserProviderCredentials: mocks.getUserProviderCredentials,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: mocks.createClient,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock("@/lib/google-drive", () => ({
  extensionForMimeType: (mimeType: string) => {
    if (mimeType === "image/jpeg") return "jpg";
    if (mimeType === "image/webp") return "webp";
    if (mimeType === "image/heic") return "heic";
    if (mimeType === "image/heif") return "heif";
    return "png";
  },
  createGoogleDriveFolder: mocks.createGoogleDriveFolder,
  getGoogleDriveAccessTokenForUser: mocks.getGoogleDriveAccessTokenForUser,
  getGoogleDriveConnection: mocks.getGoogleDriveConnection,
  isGoogleDriveMissingError: mocks.isGoogleDriveMissingError,
  markGoogleDriveFolderMissing: mocks.markGoogleDriveFolderMissing,
  parseImageDataUrl: (dataUrl: string) => {
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return null;
    return { mimeType: match[1], buffer: Buffer.from(match[2], "base64") };
  },
  updateGoogleDriveFolder: mocks.updateGoogleDriveFolder,
  uploadGoogleDriveFile: mocks.uploadGoogleDriveFile,
  deleteGoogleDriveFile: mocks.deleteGoogleDriveFile,
}));

vi.mock("@/modules/storage/backends/supabase-storage/supabase-storage-backend", () => ({
  createSupabaseStorageBackend: mocks.createSupabaseStorageBackend,
}));

vi.mock("@/modules/storage/backends/local-filesystem/local-filesystem-backend", () => ({
  createLocalFilesystemStorageBackend: mocks.createLocalFilesystemStorageBackend,
}));

import { POST } from "./route";

type TableName = "user_metadata" | "generation_runs" | "generated_images";
type FetchMock = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const png = pngFixture({ width: 8, height: 8 }).toString("base64") as string;

function okImageResponse(data = png, text = "Generated text") {
  return {
    candidates: [
      {
        content: {
          parts: [
            { text },
            { inlineData: { mimeType: "image/png", data } },
          ],
        },
      },
    ],
  };
}

function multiImageResponse(images: Array<{ data: string; mimeType?: string }>, text = "Generated text") {
  return {
    candidates: [
      {
        content: {
          parts: [
            { text },
            ...images.map((image) => ({
              inlineData: { mimeType: image.mimeType ?? "image/png", data: image.data },
            })),
          ],
        },
      },
    ],
  };
}

function textOnlyResponse(text = "Only text") {
  return {
    candidates: [{ content: { parts: [{ text }] } }],
  };
}

function gatewayImageResponse(data = png, text = "Gateway generated text") {
  return {
    choices: [
      {
        message: {
          content: text,
          images: [
            {
              image_url: {
                url: `data:image/png;base64,${data}`,
              },
            },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11 },
  };
}

function gatewayJsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "x-request-id": "req-generate-1",
      "x-litellm-call-id": "call-generate-1",
      ...init.headers,
    },
  });
}

function enableGateway() {
  process.env.KAVERO_MODEL_GATEWAY = "litellm";
  process.env.KAVERO_LITELLM_BASE_URL = "http://litellm:4000";
  process.env.KAVERO_LITELLM_API_KEY = "sk-test-secret";
  process.env.KAVERO_LITELLM_ROUTING_SECRET = "routingTestSecret_012345678901234567890123456789012345";
}

function rawRequest(body: string) {
  return new Request("http://localhost/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

function request(body: unknown) {
  return new Request("http://localhost/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function referenceImage(index: number, mimeType = "image/png") {
  return {
    dataUrl: `data:${mimeType};base64,AAAA${index}`,
    mimeType,
    name: `reference-${index}.png`,
  };
}

function validBody(overrides: Record<string, unknown> = {}) {
  const model = String(overrides.model ?? "gemini-3.1-flash-image-preview");
  const modelAlias = String(overrides.modelAlias ?? ({
    "gemini-3.1-flash-image-preview": "kavero-image-generation-default",
    "gemini-3-pro-image-preview": "kavero-image-gemini-3-pro",
    "gemini-2.5-flash-image": "kavero-image-gemini-2-5-flash",
    "gpt-image-2": "kavero-image-openai-gpt-image-2",
    "azure-gpt-image-2": "kavero-image-azure-gpt-image-2",
  }[model] ?? "kavero-image-generation-default"));
  return {
    prompt: "Generate a polished product image.",
    model,
    modelAlias,
    count: 1,
    thinking: "balanced",
    aspectRatio: "auto",
    imageSize: "1K",
    schema: "none",
    referenceImages: [],
    ...overrides,
  };
}

function createSupabaseClient(
  options: {
    user?: { id: string } | null;
    userError?: Error | null;
    metadataResult?: { data: { plan?: string; preferences?: unknown } | null; error: unknown | null };
    countResult?: { count: number | null; error: unknown | null };
  } = {},
) {
  const user = options.user === undefined ? { id: "user-1" } : options.user;
  const userError = options.userError ?? null;
  const countResult = options.countResult ?? { count: 0, error: null };
  const metadataResult = options.metadataResult ?? { data: { plan: "premium", preferences: {} }, error: null };

  const from = vi.fn((table: TableName) => {
    if (table === "user_metadata") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn(async () => metadataResult),
      };
    }

    if (table === "generation_runs") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn(async () => countResult),
      };
    }

    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(async () => ({ data: null, error: null })),
    };
  });

  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user },
        error: userError,
      })),
    },
    from,
  };
}

function createAdminClient() {
  const generationRunInsert = vi.fn(async (): Promise<{ error: unknown | null }> => ({ error: null }));
  const generatedImageInsert = vi.fn(async (): Promise<{ error: unknown | null }> => ({ error: null }));
  const generationRunDeleteEqUser = vi.fn(async (): Promise<{ error: unknown | null }> => ({ error: null }));
  const generationRunDeleteEqId = vi.fn(() => ({ eq: generationRunDeleteEqUser }));
  const generationRunDelete = vi.fn(() => ({ eq: generationRunDeleteEqId }));
  const recoveryRead = vi.fn(async (): Promise<{ data: Record<string, unknown> | null; error: unknown }> => ({ data: null, error: null }));
  const recoveryQuery = { eq: vi.fn(), maybeSingle: recoveryRead };
  recoveryQuery.eq.mockReturnValue(recoveryQuery);
  const recoverySelect = vi.fn(() => recoveryQuery);
  const from = vi.fn((table: TableName) => {
    if (table === "generation_runs") {
      return {
        insert: generationRunInsert,
        select: recoverySelect,
        delete: generationRunDelete,
      };
    }

    if (table === "generated_images") {
      return {
        insert: generatedImageInsert,
        select: recoverySelect,
      };
    }

    return {};
  });

  return {
    from,
    __mocks: {
      generationRunInsert,
      recoveryRead,
      recoverySelect,
      recoveryQuery,
      generatedImageInsert,
      generationRunDelete,
      generationRunDeleteEqId,
      generationRunDeleteEqUser,
    },
  };
}

function managedObject(
  purpose: "generated-image" | "generated-metadata",
  name: string,
  mimeType: string,
  objectKey = `users/user-1/${purpose}/${name}`,
  backendProviderId = "supabase-storage",
) {
  return {
    ref: {
      providerId: "kavero-managed",
      kind: "managed",
      purpose,
      objectKey,
      bucket: purpose === "generated-image" ? "kavero-generated-images" : "kavero-generated-metadata",
      path: objectKey,
      externalId: null,
      externalUrl: null,
      metadata: { backendProviderId, name, contentType: mimeType },
      status: "available",
      version: 1,
    },
    name,
    mimeType,
  };
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

// Existing transport and persistence cases assume the deployment passed its probe.
beforeEach(() => {
  const checked = vi.spyOn(evidence, "requireEvidence").mockReturnValue(null);
  return () => checked.mockRestore();
});

describe("/api/generate POST", () => {
  afterEach(() => vi.unstubAllEnvs());
  let supabase: ReturnType<typeof createSupabaseClient>;
  let admin: ReturnType<typeof createAdminClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});

    supabase = createSupabaseClient();
    admin = createAdminClient();

    mocks.createClient.mockResolvedValue(supabase);
    mocks.createAdminClient.mockReturnValue(admin);
    mocks.getUserProviderApiKey.mockResolvedValue("gemini-key");
    mocks.getUserProviderCredentials.mockResolvedValue(null);
    mocks.getGoogleDriveConnection.mockResolvedValue({
      folder_id: "folder-1",
    });
    mocks.beginSubmission.mockImplementation(async () => ({ operation: {
      id: "00000000-0000-4000-8000-000000000001", warning: null,
      runVariant: async (_index: number, _signal: AbortSignal, generate: () => Promise<unknown>) => generate(),
      cancelQueued: async () => {}, confirmSaveHandoff: async () => {},
      saveIdentity: (images: Array<{ id: string }>) => ({ batchId: "00000000-0000-4000-8000-000000000001", imageIds: Object.fromEntries(images.map(image => [image.id, image.id])) }),
    } }));
    mocks.persist.mockResolvedValue({ saved: 1, warning: null, storageLabel: "Google Drive", generationId: "saved-run", generatedImageIds: ["saved-image"] });
    mocks.getGoogleDriveAccessTokenForUser.mockResolvedValue("drive-token");
    mocks.deleteGoogleDriveFile.mockResolvedValue(undefined);
    mocks.uploadGoogleDriveFile.mockResolvedValue({
      id: "drive-file-1",
      name: "image.png",
      webViewLink: "https://drive.example/image",
    });
    mocks.createGoogleDriveFolder.mockResolvedValue({ id: "replacement-folder" });
    mocks.isGoogleDriveMissingError.mockReturnValue(false);
    mocks.managedEnsureReady.mockResolvedValue({
      providerId: "kavero-managed",
      kind: "managed",
      ready: true,
      connected: true,
    });
    mocks.managedUploadObject.mockImplementation(async (input: { purpose: "generated-image" | "generated-metadata"; name: string; mimeType: string; metadata?: Record<string, unknown> }) =>
      managedObject(
        input.purpose,
        input.name,
        input.mimeType,
        typeof input.metadata?.objectKey === "string" ? input.metadata.objectKey : undefined,
      ),
    );
    mocks.managedDeleteObject.mockResolvedValue(undefined);
    mocks.createSupabaseStorageBackend.mockReturnValue({
      id: "supabase-storage",
      kind: "managed",
      ensureReady: mocks.managedEnsureReady,
      uploadObject: mocks.managedUploadObject,
      deleteObject: mocks.managedDeleteObject,
    });
    mocks.createLocalFilesystemStorageBackend.mockReturnValue({
      id: "local-filesystem",
      kind: "managed",
      ensureReady: mocks.managedEnsureReady,
      uploadObject: vi.fn(async (input: { purpose: "generated-image" | "generated-metadata"; name: string; mimeType: string; metadata?: Record<string, unknown> }) =>
        managedObject(
          input.purpose,
          input.name,
          input.mimeType,
          typeof input.metadata?.objectKey === "string" ? input.metadata.objectKey : undefined,
          "local-filesystem",
        ),
      ),
      deleteObject: mocks.managedDeleteObject,
    });
    mocks.generateContent.mockResolvedValue(okImageResponse());
    mocks.googleGenAI.mockImplementation(function GoogleGenAI() {
      return {
      models: { generateContent: mocks.generateContent },
      };
    });
    delete process.env.KAVERO_STORAGE_PROVIDER;
    delete process.env.KAVERO_MANAGED_STORAGE_BACKEND;
    delete process.env.KAVERO_MODEL_GATEWAY;
    delete process.env.KAVERO_LITELLM_BASE_URL;
    delete process.env.KAVERO_LITELLM_API_KEY;
    delete process.env.KAVERO_LITELLM_ROUTING_SECRET;
    delete process.env.KAVERO_MODEL_GATEWAY_CREDENTIAL_MODE;
  });

  it("returns the current auth error for unauthenticated users", async () => {
    supabase = createSupabaseClient({ user: null });
    mocks.createClient.mockResolvedValueOnce(supabase);

    const response = await POST(request(validBody()));

    expect(response.status).toBe(401);
    await expect(json(response)).resolves.toMatchObject({ error: "Sign in to generate images." });
    expect(mocks.getUserProviderApiKey).not.toHaveBeenCalled();
  });

  it("blocks missing capability evidence before provider traffic", async () => {
    vi.mocked(evidence.requireEvidence).mockRestore();
    const response = await POST(request(validBody()));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({code:"verification-required", error:expect.stringMatching(/verif/i)});
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("returns the current provider-key error when Gemini key is missing", async () => {
    mocks.getUserProviderApiKey.mockResolvedValueOnce(null);

    const response = await POST(request(validBody()));

    expect(response.status).toBe(403);
    await expect(json(response)).resolves.toMatchObject({
      error: "Add your Gemini API key in Settings before generating.",
    });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("returns the current provider-key load error when the helper throws", async () => {
    mocks.getUserProviderApiKey.mockRejectedValueOnce(new Error("vault unavailable"));

    const response = await POST(request(validBody()));

    expect(response.status).toBe(500);
    await expect(json(response)).resolves.toMatchObject({
      error: "Unable to load your Gemini API key.",
    });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("returns the current invalid JSON error", async () => {
    const response = await POST(rawRequest("{"));

    expect(response.status).toBe(400);
    await expect(json(response)).resolves.toMatchObject({
      error: "Request body must be valid JSON.",
    });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("returns the current validation error for missing prompt", async () => {
    const response = await POST(request(validBody({ prompt: "" })));
    const body = await json(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid generation parameters.");
    expect(body.details).toMatchObject({ fieldErrors: { prompt: expect.any(Array) } });
  });

  it("returns the current validation error for invalid model", async () => {
    const response = await POST(request(validBody({ model: "not-a-model" })));
    const body = await json(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid generation parameters.");
    expect(body.details).toMatchObject({ fieldErrors: { model: expect.any(Array) } });
  });

  it("returns the current validation error for invalid count bounds", async () => {
    const lowResponse = await POST(request(validBody({ count: 0 })));
    const highResponse = await POST(request(validBody({ count: 17 })));

    expect(lowResponse.status).toBe(400);
    expect(await json(lowResponse)).toMatchObject({
      error: "Invalid generation parameters.",
      details: { fieldErrors: { count: expect.any(Array) } },
    });
    expect(highResponse.status).toBe(400);
    expect(await json(highResponse)).toMatchObject({
      error: "Invalid generation parameters.",
      details: { fieldErrors: { count: expect.any(Array) } },
    });
  });

  it("returns the current validation error for unsupported reference image MIME type", async () => {
    const response = await POST(
      request(validBody({ referenceImages: [referenceImage(1, "image/gif")] })),
    );
    const body = await json(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid generation parameters.");
    expect(body.details).toMatchObject({ fieldErrors: { referenceImages: expect.any(Array) } });
  });

  it("rejects incomplete image-edit lineage before provider traffic", async () => {
    const response = await POST(request(validBody({ sourceGenerationId: "run-source" })));
    const body = await json(response);

    expect(response.status).toBe(400);
    expect(body.details).toMatchObject({ fieldErrors: { sourceGenerationId: expect.any(Array) } });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("rejects edit lineage without exactly one source image", async () => {
    const response = await POST(request(validBody({
      sourceGenerationId: "run-source",
      sourceImageId: "image-source",
      clientRunId: "run-edit",
      referenceImages: [],
    })));
    const body = await json(response);

    expect(response.status).toBe(400);
    expect(body.details).toMatchObject({ fieldErrors: { referenceImages: ["Iterative editing requires exactly one source image."] } });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("enforces the current reference image limit for gemini-2.5-flash-image", async () => {
    const response = await POST(
      request(
        validBody({
          model: "gemini-2.5-flash-image",
          referenceImages: Array.from({ length: 4 }, (_, index) => referenceImage(index)),
        }),
      ),
    );
    const body = await json(response);

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Invalid generation parameters.",
      details: {
        fieldErrors: {
          referenceImages: ["Nano Banana supports up to 3 reference images."],
        },
      },
    });
  });

  it("enforces the current reference image limit for Gemini 3 image models", async () => {
    const response = await POST(
      request(
        validBody({
          model: "gemini-3-pro-image-preview",
          referenceImages: Array.from({ length: 15 }, (_, index) => referenceImage(index)),
        }),
      ),
    );
    const body = await json(response);

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Invalid generation parameters.",
      details: {
        fieldErrors: {
          referenceImages: ["Nano Banana Pro supports up to 14 reference images."],
        },
      },
    });
  });

  it("returns the current data URL MIME mismatch error after schema validation", async () => {
    const response = await POST(
      request(
        validBody({
          referenceImages: [
            {
              dataUrl: "data:image/jpeg;base64,AAAA",
              mimeType: "image/png",
              name: "reference.png",
            },
          ],
        }),
      ),
    );

    expect(response.status).toBe(400);
    await expect(json(response)).resolves.toMatchObject({
      error: "reference.png mimeType does not match the data URL.",
    });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("returns generated image data URLs and model metadata from Gemini image output", async () => {
    const response = await POST(request(validBody()));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(mocks.getUserProviderCredentials).not.toHaveBeenCalled();
    expect(body).toMatchObject({
      model: "gemini-3.1-flash-image-preview",
      modelLabel: "Nano Banana 2",
      kind: "image",
      text: "Generated text",
      settings: {
        count: 1,
        thinking: "balanced",
        aspectRatio: "auto",
        imageSize: "1K",
        schema: "none",
      },
    });
    expect(body.images).toEqual([
      expect.objectContaining({
        variant: 1,
        mimeType: "image/png",
        dataUrl: `data:image/png;base64,${png}`,
        text: "Generated text",
      }),
    ]);
    expect(body.warnings).toEqual(["Saved 1 image to Google Drive."]);
    expect(body.persistence).toEqual({
      generationId: expect.any(String),
      generatedImageIds: [expect.any(String)],
    });
  });

  it("persists bounded sequence lineage metadata and returns the stable history IDs", async () => {
    const sequenceContext = {
      sequenceId: "11111111-1111-4111-8111-111111111111",
      planRevisionId: "22222222-2222-4222-8222-222222222222",
      frameId: "frame-1",
      framePosition: 1,
      attemptId: "33333333-3333-4333-8333-333333333333",
      referenceIds: ["reference-1"],
      sourceOutputIds: [],
    };
    const response = await POST(request(validBody({ sequenceContext })));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.persistence).toEqual({
      generationId: expect.any(String),
      generatedImageIds: [expect.any(String)],
    });
    const persistence = body.persistence as { generatedImageIds: string[] };
    expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ sequenceContext }),
    }));
    expect(persistence.generatedImageIds).toEqual(["saved-image"]);
  });

  it("persists Gemini edit lineage and the selected source reference without mutating the source", async () => {
    const response = await POST(request(validBody({
      prompt: "Make the windows glow warmly",
      count: 1,
      referenceImages: [referenceImage(1)],
      sourceGenerationId: "run-source",
      sourceImageId: "image-source",
      clientRunId: "run-edit",
    })));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(mocks.generateContent).toHaveBeenCalledOnce();
    expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({
      prompt: "Make the windows glow warmly",
      settings: expect.objectContaining({
        sourceGenerationId: "run-source",
        sourceImageId: "image-source",
        clientRunId: "run-edit",
      }),
      referenceImages: expect.arrayContaining([expect.objectContaining({ mimeType: "image/png", name: "reference-1.png" })]),
    }));
    expect(body.settings).toMatchObject({
      sourceGenerationId: "run-source",
      sourceImageId: "image-source",
      clientRunId: "run-edit",
    });
  });

  it("uses the selected image-generation alias through LiteLLM when the gateway is configured", async () => {
    enableGateway();
    const fetchImpl = vi.fn<FetchMock>(async () => gatewayJsonResponse(gatewayImageResponse()));
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody({ count: 1 })));
    const body = await json(response);
    const requestBody = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as {
      model: string;
      modalities: string[];
    };

    expect(response.status).toBe(200);
    expect(requestBody.model).toBe("kavero-image-generation-default");
    expect(requestBody.modalities).toEqual(["image", "text"]);
    expect(requestBody).not.toHaveProperty("api_key");
    expect(mocks.getUserProviderCredentials).toHaveBeenCalledWith("user-1", "google-gemini");
    expect(mocks.getUserProviderApiKey).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(body).toMatchObject({
      model: "kavero-image-generation-default",
      modelLabel: "Nano Banana 2",
      kind: "image",
      text: "Gateway generated text",
    });
    expect(body.images).toEqual([
      expect.objectContaining({
        variant: 1,
        mimeType: "image/png",
        dataUrl: `data:image/png;base64,${png}`,
        text: "Gateway generated text",
      }),
    ]);
    expect(body.warnings).toEqual(["Saved 1 image to Google Drive."]);
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).toContain('\\"credentialSource\\":\\"gateway-env\\"');
  });

  it("generates and persists GPT Image 2 text-to-image output through the selected image slot", async () => {
    enableGateway();
    supabase = createSupabaseClient({
      metadataResult: { data: { plan: "premium", preferences: { modelProviders: {
        chatOrchestrationModelAlias: "kavero-chat-orchestration-default",
        imageGenerationModelAlias: "kavero-image-openai-gpt-image-2",
      } } }, error: null },
    });
    mocks.createClient.mockResolvedValue(supabase);
    mocks.getUserProviderCredentials.mockResolvedValueOnce({ apiKey: "openai-user-key-0123456789" });
    const fetchImpl = vi.fn<FetchMock>(async () => gatewayJsonResponse({
      data: [{ b64_json: png, revised_prompt: "Revised product image" }],
    }));
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody({
      model: "gpt-image-2",
      imageSize: "1024x1024",
      aspectRatio: "1:1",
      quality: "high",
      background: "opaque",
    })));
    const body = await json(response);
    const [url, init] = fetchImpl.mock.calls[0]!;
    const outbound = JSON.parse(String(init?.body));

    expect(response.status).toBe(200);
    expect(String(url)).toBe("http://litellm:4000/v1/images/generations");
    expect(init?.headers).toEqual(expect.objectContaining({ "x-kavero-routing-signature": expect.stringMatching(/^[a-f0-9]{64}$/) }));
    expect(outbound).toMatchObject({
      model: "kavero-image-openai-gpt-image-2",
      n: 1,
      size: "1024x1024",
      quality: "high",
      background: "opaque",
      api_key: "openai-user-key-0123456789",
    });
    expect(body).toMatchObject({
      model: "kavero-image-openai-gpt-image-2",
      modelLabel: "GPT Image 2",
      images: [{ dataUrl: `data:image/png;base64,${png}`, mimeType: "image/png" }],
    });
    expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({
      model: "kavero-image-openai-gpt-image-2",
      modelLabel: "GPT Image 2",
    }));
  });

  it("generates and persists Azure GPT Image 2 through its independent signed route", async () => {
    enableGateway();
    supabase = createSupabaseClient({
      metadataResult: { data: { plan: "premium", preferences: { modelProviders: {
        chatOrchestrationModelAlias: "kavero-chat-orchestration-default",
        imageGenerationModelAlias: "kavero-image-azure-gpt-image-2",
      } } }, error: null },
    });
    mocks.createClient.mockResolvedValue(supabase);
    const credentials = {
      apiKey: "azure-image-key-012345678901234567890",
      apiBase: "https://images.openai.azure.com",
      apiVersion: "2024-02-01",
      deploymentName: "image-deployment",
      baseModel: "gpt-image-2",
    };
    mocks.getUserProviderCredentials.mockResolvedValueOnce(credentials);
    const fetchImpl = vi.fn<FetchMock>(async () => gatewayJsonResponse({
      data: [{ b64_json: png }],
    }));
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody({
      model: "azure-gpt-image-2",
      imageSize: "1024x1024",
      aspectRatio: "1:1",
      quality: "low",
    })));
    const body = await json(response);
    const [url, init] = fetchImpl.mock.calls[0]!;
    const outbound = JSON.parse(String(init?.body));

    expect(response.status).toBe(200);
    expect(String(url)).toBe("http://litellm:4000/v1/images/generations");
    expect(init?.headers).toEqual(expect.objectContaining({ "x-kavero-routing-signature": expect.stringMatching(/^[a-f0-9]{64}$/) }));
    expect(mocks.getUserProviderCredentials).toHaveBeenCalledWith("user-1", "azure-openai-image");
    expect(outbound).toMatchObject({
      model: "kavero-image-azure-gpt-image-2",
      user_config: { model_list: [{
        model_name: "kavero-image-azure-gpt-image-2",
        litellm_params: {
          model: "azure/image-deployment",
          api_key: credentials.apiKey,
          api_base: credentials.apiBase,
          api_version: "2024-02-01",
        },
      }] },
    });
    expect(body).toMatchObject({
      model: "kavero-image-azure-gpt-image-2",
      modelLabel: "Azure OpenAI image deployment",
    });
    expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({
      model: "kavero-image-azure-gpt-image-2",
      modelLabel: "Azure OpenAI image deployment",
    }));
  });

  it("rejects Azure image references before upstream traffic and persistence", async () => {
    enableGateway();
    supabase = createSupabaseClient({ metadataResult: { data: { plan: "premium", preferences: { modelProviders: {
      imageGenerationModelAlias: "kavero-image-azure-gpt-image-2",
    } } }, error: null } });
    mocks.createClient.mockResolvedValue(supabase);
    const fetchImpl = vi.fn<FetchMock>();
    vi.stubGlobal("fetch", fetchImpl);
    const response = await POST(request(validBody({
      model: "azure-gpt-image-2",
      imageSize: "auto",
      referenceImages: [referenceImage(1)],
    })));
    expect(response.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("creates no persistence side effects for malformed Azure image responses", async () => {
    enableGateway();
    supabase = createSupabaseClient({ metadataResult: { data: { plan: "premium", preferences: { modelProviders: {
      imageGenerationModelAlias: "kavero-image-azure-gpt-image-2",
    } } }, error: null } });
    mocks.createClient.mockResolvedValue(supabase);
    mocks.getUserProviderCredentials.mockResolvedValueOnce({
      apiKey: "azure-image-key-012345678901234567890",
      apiBase: "https://images.openai.azure.com",
      apiVersion: "2024-02-01",
      deploymentName: "image-deployment",
      baseModel: "gpt-image-2",
    });
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => gatewayJsonResponse({ data: [] })));
    const response = await POST(request(validBody({ model: "azure-gpt-image-2", imageSize: "auto" })));
    expect(response.status).toBe(502);
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(admin.__mocks.generatedImageInsert).not.toHaveBeenCalled();
  });

  it("rejects GPT Image 2 references before upstream traffic and persists nothing", async () => {
    enableGateway();
    const fetchImpl = vi.fn<FetchMock>();
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody({
      model: "gpt-image-2",
      imageSize: "auto",
      referenceImages: [referenceImage(1)],
    })));

    expect(response.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("fails closed for GPT Image 2 mask requests before upstream traffic", async () => {
    enableGateway();
    const fetchImpl = vi.fn<FetchMock>();
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody({
      model: "gpt-image-2",
      imageSize: "auto",
      mask: { dataUrl: "data:image/png;base64,AAAA", mimeType: "image/png" },
    })));

    expect(response.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("creates no persistence side effects for malformed GPT Image 2 responses", async () => {
    enableGateway();
    supabase = createSupabaseClient({ metadataResult: { data: { plan: "premium", preferences: { modelProviders: {
      imageGenerationModelAlias: "kavero-image-openai-gpt-image-2",
    } } }, error: null } });
    mocks.createClient.mockResolvedValue(supabase);
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => gatewayJsonResponse({ data: [{ b64_json: "not valid base64!" }] })));

    const response = await POST(request(validBody({ model: "gpt-image-2", imageSize: "auto" })));

    expect(response.status).toBe(502);
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(admin.__mocks.generatedImageInsert).not.toHaveBeenCalled();
  });

  it("queues a matching selection without starting provider work in the request", async () => {
    vi.stubEnv("KAVERO_GENERATION_QUEUE", "client");
    const rpc = vi.fn().mockResolvedValue({ data: "queued" });
    mocks.createAdminClient.mockReturnValue({ ...admin, rpc });
    const req = request(validBody({ clientRunId: "matching-model" }));
    req.headers.set("x-kavero-generation-owner", "user-1");
    req.headers.set("Prefer", "respond-async");

    const response = await POST(req);
    expect(response.status).toBe(202);
    expect(await json(response)).toEqual({ jobId: "queued", owner: "user-1" });
    expect(rpc).toHaveBeenCalledOnce();
    expect(mocks.beginSubmission).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it.each(["direct", "gateway", "queue"])("rejects a different Gemini model behind the selected alias before %s admission", async mode => {
    if (mode === "gateway") enableGateway();
    vi.stubEnv("KAVERO_GENERATION_QUEUE", mode === "queue" ? "client" : "");
    const rpc = vi.fn().mockResolvedValue({ data: "queued" });
    mocks.createAdminClient.mockReturnValue({ ...admin, rpc });
    const fetchImpl = vi.fn<FetchMock>();
    vi.stubGlobal("fetch", fetchImpl);
    const req = request(validBody({
      modelAlias: DEFAULT_IMAGE_GENERATION_MODEL_ALIAS,
      model: "gemini-3-pro-image-preview",
      clientRunId: "different-model",
    }));
    req.headers.set("x-kavero-generation-owner", "user-1");
    if (mode === "queue") req.headers.set("Prefer", "respond-async");

    const response = await POST(req);
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({
      details: { code: "model-selection-stale", selectedModelAlias: DEFAULT_IMAGE_GENERATION_MODEL_ALIAS },
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(mocks.beginSubmission).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns a structured stale-selection conflict before upstream traffic", async () => {
    enableGateway();
    supabase = createSupabaseClient({ metadataResult: { data: { preferences: { modelProviders: {
      imageGenerationModelAlias: "kavero-image-openai-gpt-image-2",
    } } }, error: null } });
    mocks.createClient.mockResolvedValue(supabase);
    const fetchImpl = vi.fn<FetchMock>();
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody({ modelAlias: DEFAULT_IMAGE_GENERATION_MODEL_ALIAS })));

    expect(response.status).toBe(409);
    await expect(json(response)).resolves.toMatchObject({
      details: { code: "model-selection-stale", selectedModelAlias: "kavero-image-openai-gpt-image-2" },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("injects only trusted image credentials and strips reserved caller fields", async () => {
    enableGateway();
    mocks.getUserProviderCredentials.mockResolvedValueOnce({ apiKey: "user-gemini-key-0123456789" });
    const fetchImpl = vi.fn<FetchMock>(async () => gatewayJsonResponse(gatewayImageResponse()));
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody({
      api_key: "browser-key",
      api_base: "https://browser.invalid",
      base_url: "https://browser.invalid",
      api_version: "browser-version",
      user_config: { api_key: "nested-browser-key" },
    })));
    const outbound = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body));

    expect(response.status).toBe(200);
    expect(outbound.api_key).toBe("user-gemini-key-0123456789");
    expect(outbound).not.toHaveProperty("api_base");
    expect(outbound).not.toHaveProperty("base_url");
    expect(outbound).not.toHaveProperty("api_version");
    expect(outbound).not.toHaveProperty("user_config");
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).toContain('\\"credentialSource\\":\\"user-byok\\"');
  });

  it("rejects missing required image credentials before any provider call", async () => {
    enableGateway();
    vi.stubEnv("KAVERO_MODEL_GATEWAY_CREDENTIAL_MODE", "user-required");
    const fetchImpl = vi.fn<FetchMock>();
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody()));

    expect(response.status).toBe(403);
    await expect(json(response)).resolves.toMatchObject({ details: { code: "provider-credentials-required" } });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("uses env-only without loading user credentials", async () => {
    enableGateway();
    vi.stubEnv("KAVERO_MODEL_GATEWAY_CREDENTIAL_MODE", "env-only");
    const fetchImpl = vi.fn<FetchMock>(async () => gatewayJsonResponse(gatewayImageResponse()));
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody()));
    const outbound = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body));

    expect(response.status).toBe(200);
    expect(mocks.getUserProviderCredentials).not.toHaveBeenCalled();
    expect(outbound).not.toHaveProperty("api_key");
  });

  it("fails safely when the image credential store is unavailable", async () => {
    enableGateway();
    mocks.getUserProviderCredentials.mockRejectedValueOnce(new Error("vault secret payload"));
    const fetchImpl = vi.fn<FetchMock>();
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody()));
    const body = await json(response);

    expect(response.status).toBe(500);
    expect(body).toMatchObject({ details: { code: "provider-credentials-unavailable" } });
    expect(JSON.stringify(body)).not.toContain("vault secret payload");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("falls back to the image-generation default when the stored alias is for the wrong slot", async () => {
    enableGateway();
    supabase = createSupabaseClient({
      metadataResult: {
        data: {
          plan: "premium",
          preferences: {
            modelProviders: {
              imageGenerationModelAlias: "kavero-chat-orchestration-default",
            },
          },
        },
        error: null,
      },
    });
    mocks.createClient.mockResolvedValue(supabase);
    const fetchImpl = vi.fn<FetchMock>(async () => gatewayJsonResponse(gatewayImageResponse()));
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody()));
    const requestBody = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as { model: string };

    expect(response.status).toBe(200);
    expect(requestBody.model).toBe("kavero-image-generation-default");
  });

  it("persists gateway generations with generic alias and label metadata", async () => {
    enableGateway();
    vi.stubGlobal("fetch", vi.fn(async () => gatewayJsonResponse(gatewayImageResponse(png))));

    const response = await POST(request(validBody({ prompt: "Gateway product image" })));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.model).toBe("kavero-image-generation-default");
    expect(mocks.persist).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        prompt: "Gateway product image",
        model: "kavero-image-generation-default",
        modelLabel: "Nano Banana 2",
      }),
    );
    expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({ images: expect.arrayContaining([expect.objectContaining({ mimeType: "image/png" })]) }));
  });

  it("preserves partial generation warning behavior on the gateway path", async () => {
    enableGateway();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(gatewayJsonResponse(gatewayImageResponse(png, "First gateway result")))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "contains data:image/png;base64,SECRET" } }), {
          status: 503,
          headers: { "x-litellm-call-id": "call-failed" },
        }),
      );
    vi.stubGlobal("fetch", fetchImpl);

    const response = await POST(request(validBody({ count: 2 })));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(body.text).toBe("First gateway result");
    expect(body.warnings).toEqual([
      "Some outputs did not complete. Review the received images before starting another generation; active provider work may still be billable.",
      "Saved 1 image to Google Drive.",
    ]);
    expect(JSON.stringify(body)).not.toContain("SECRET");
  });

  it("returns a safe error for empty gateway image responses", async () => {
    enableGateway();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        gatewayJsonResponse({
          choices: [{ message: { content: "No image", images: [] } }],
        }),
      ),
    );

    const response = await POST(request(validBody()));
    const body = await json(response);

    expect(response.status).toBe(502);
    expect(body).toMatchObject({
      error: "Image generation returned an invalid response.",
      details: { warnings: ["Some outputs did not complete. Review the received images before starting another generation; active provider work may still be billable."] },
    });
    expect(JSON.stringify(body)).not.toContain("data:image");
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("returns a safe gateway configuration error without falling back to Gemini", async () => {
    process.env.KAVERO_MODEL_GATEWAY = "litellm";
    delete process.env.KAVERO_LITELLM_BASE_URL;
    process.env.KAVERO_LITELLM_API_KEY = "sk-test-secret";
    process.env.KAVERO_LITELLM_ROUTING_SECRET = "routingTestSecret_012345678901234567890123456789012345";

    const response = await POST(request(validBody()));

    expect(response.status).toBe(503);
    await expect(json(response)).resolves.toMatchObject({
      error: "Image generation model gateway is not configured correctly.",
      details: { code: "model-gateway-configuration" },
    });
    expect(mocks.getUserProviderApiKey).not.toHaveBeenCalled();
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it.each([false, true])("rejects undecodable provider bytes before saving (gateway=%s)", async gateway => {
    const truncated = png.slice(0, 48);
    if (gateway) {
      enableGateway();
      vi.stubGlobal("fetch", vi.fn(async () => gatewayJsonResponse(gatewayImageResponse(truncated))));
    } else {
      mocks.generateContent.mockResolvedValueOnce(okImageResponse(truncated));
    }
    const response = await POST(request(validBody()));
    expect(response.status).toBe(502);
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(await response.text()).not.toContain(truncated);
  });

  it("keeps the original variant when a sibling returns only text", async () => {
    mocks.generateContent.mockResolvedValueOnce(textOnlyResponse("Only text"));
    const response = await POST(request(validBody({ count: 2 })));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.images).toEqual([expect.objectContaining({ variant: 2 })]);
    expect(body.warnings).toContainEqual(expect.stringContaining("Some outputs did not complete"));
    expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({ images: [expect.objectContaining({ variant: 2 })] }));
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it.each(["jpeg", "webp"] as const)("keeps original %s bytes after decoding", async format => {
    const { default: sharp } = await import("sharp");
    const bytes = await sharp(Buffer.from(png, "base64")).toFormat(format).toBuffer();
    const data = bytes.toString("base64");
    mocks.generateContent.mockResolvedValueOnce(multiImageResponse([{ data, mimeType: `image/${format}` }]));
    const response = await POST(request(validBody()));
    expect(response.status).toBe(200);
    expect((await response.json()).images[0].dataUrl).toBe(`data:image/${format};base64,${data}`);
  });

  it("rejects an image whose format differs from its declared MIME type", async () => {
    mocks.generateContent.mockResolvedValueOnce(multiImageResponse([{ data: png, mimeType: "image/jpeg" }]));
    const response = await POST(request(validBody()));
    expect(response.status).toBe(502);
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("preserves current partial Gemini failure warning behavior", async () => {
    mocks.generateContent
      .mockReset()
      .mockResolvedValueOnce(okImageResponse(png, "First result"))
      .mockRejectedValueOnce(new Error("Gemini failed"));

    const response = await POST(request(validBody({ count: 2 })));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect(body.text).toBe("First result");
    expect(body.warnings).toEqual([
      "Some outputs did not complete. Review the received images before starting another generation; active provider work may still be billable.",
      "Saved 1 image to Google Drive.",
    ]);
  });

  it("returns the current error when the model returns no image", async () => {
    mocks.generateContent.mockResolvedValueOnce(textOnlyResponse("Only text"));

    const response = await POST(request(validBody()));

    expect(response.status).toBe(500);
    await expect(json(response)).resolves.toMatchObject({
      error: "Only text",
      details: { warnings: [] },
    });
  });

  it("keeps current imageSize behavior for gemini-2.5-flash-image", async () => {
    supabase = createSupabaseClient({ metadataResult: { data: { preferences: { modelProviders: { imageGenerationModelAlias: "kavero-image-gemini-2-5-flash" } } }, error: null } });
    mocks.createClient.mockResolvedValue(supabase);
    const response = await POST(
      request(validBody({ model: "gemini-2.5-flash-image", aspectRatio: "auto", imageSize: "4K" })),
    );
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(mocks.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-2.5-flash-image",
        config: expect.objectContaining({
          imageConfig: undefined,
          thinkingConfig: undefined,
        }),
      }),
    );
    expect(body.warnings).toContain(
      "Gemini 2.5 Flash Image ignores imageSize and generates at its fixed model resolution.",
    );
  });

  it("keeps current imageSize and aspectRatio behavior for Gemini 3 image models", async () => {
    supabase = createSupabaseClient({ metadataResult: { data: { preferences: { modelProviders: { imageGenerationModelAlias: "kavero-image-gemini-3-pro" } } }, error: null } });
    mocks.createClient.mockResolvedValue(supabase);
    const response = await POST(
      request(
        validBody({
          model: "gemini-3-pro-image-preview",
          aspectRatio: "16:9",
          imageSize: "2K",
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(mocks.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-3-pro-image",
        config: expect.objectContaining({
          imageConfig: { aspectRatio: "16:9", imageSize: "2K" },
          thinkingConfig: undefined,
        }),
      }),
    );
  });

  it("sends thinking config only for stable Gemini 3.1 Flash Image from saved preview IDs", async () => {
    await POST(request(validBody({ model: "gemini-3.1-flash-image-preview", thinking: "deep" })));
    expect(mocks.generateContent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: "gemini-3.1-flash-image",
        config: expect.objectContaining({ thinkingConfig: { thinkingLevel: "HIGH" } }),
      }),
    );

    mocks.generateContent.mockClear();
    supabase = createSupabaseClient({ metadataResult: { data: { preferences: { modelProviders: { imageGenerationModelAlias: "kavero-image-gemini-3-pro" } } }, error: null } });
    mocks.createClient.mockResolvedValue(supabase);
    await POST(request(validBody({ model: "gemini-3-pro-image-preview", thinking: "deep" })));

    expect(mocks.generateContent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: "gemini-3-pro-image",
        config: expect.objectContaining({ thinkingConfig: undefined }),
      }),
    );
  });



  it.each([false, true])("bounds real route dispatch and preserves all variants (gateway=%s)", async (gateway) => {
    vi.stubEnv("KAVERO_GENERATION_CONCURRENCY", "1");
    if (gateway) enableGateway();
    const release: Array<() => void> = [];
    let active = 0, peak = 0;
    const provider = async () => {
      active++; peak = Math.max(peak, active);
      await new Promise<void>((resolve) => release.push(resolve));
      active--;
      return gateway ? gatewayJsonResponse(gatewayImageResponse()) : okImageResponse();
    };
    const transport = vi.fn(provider);
    if (gateway) vi.stubGlobal("fetch", transport);
    else mocks.generateContent.mockImplementation(transport);
    const response = POST(request(validBody({ count: 3 })));
    await vi.waitFor(() => expect(release).toHaveLength(1));
    expect(transport).toHaveBeenCalledTimes(1);
    for (let index = 0; index < 3; index++) {
      await vi.waitFor(() => expect(release).toHaveLength(index + 1));
      release[index]!();
    }
    const reply = await response;
    expect(reply.status).toBe(200); expect(peak).toBe(1);
    expect((await json(reply)).images).toHaveLength(3);
    if (gateway) expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    else expect(mocks.generateContent.mock.calls[0]?.[0].config).toMatchObject({ abortSignal: expect.any(AbortSignal), httpOptions: { retryOptions: { attempts: 1 } } });
  });

  it.each([false, true])("stops queued variants on cancellation and retains a returned active image (gateway=%s)", async (gateway) => {
    vi.stubEnv("KAVERO_GENERATION_CONCURRENCY", "1");
    if (gateway) enableGateway();
    const controller = new AbortController();
    let finish!: () => void;
    const provider = vi.fn(async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return gateway ? gatewayJsonResponse(gatewayImageResponse()) : okImageResponse();
    });
    if (gateway) vi.stubGlobal("fetch", provider); else mocks.generateContent.mockImplementation(provider);
    const response = POST(new Request("http://localhost/api/generate", { method: "POST", signal: controller.signal, body: JSON.stringify(validBody({ count: 3 })) }));
    await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce());
    controller.abort(); finish();
    const reply = await response;
    expect(reply.status).toBe(200); expect(provider).toHaveBeenCalledOnce();
    expect((await json(reply)).images).toHaveLength(1);
    expect(mocks.persist).toHaveBeenCalledOnce();
  });

  it.each([false, true])("rejects aggregate reference size before provider work (gateway=%s)", async (gateway) => {
    vi.stubEnv("KAVERO_GENERATION_MAX_REFERENCE_BYTES", "2");
    if (gateway) enableGateway();
    const transport = vi.fn(); vi.stubGlobal("fetch", transport);
    const response = await POST(request(validBody({ referenceImages: [referenceImage(1), referenceImage(2)] })));
    expect(response.status).toBe(413);
    expect(mocks.generateContent).not.toHaveBeenCalled(); expect(transport).not.toHaveBeenCalled(); expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("rejects oversized JSON and invalid operator settings before dispatch", async () => {
    vi.stubEnv("KAVERO_GENERATION_MAX_BODY_BYTES", "5");
    expect((await POST(request(validBody()))).status).toBe(413);
    vi.stubEnv("KAVERO_GENERATION_CONCURRENCY", "0");
    expect((await POST(request(validBody()))).status).toBe(503);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it("shares admission across owners without mixing their Gemini keys or save ownership", async () => {
    vi.stubEnv("KAVERO_GENERATION_CONCURRENCY", "1");
    mocks.createClient.mockResolvedValueOnce(createSupabaseClient({ user: { id: "owner-a" } })).mockResolvedValueOnce(createSupabaseClient({ user: { id: "owner-b" } }));
    mocks.getUserProviderApiKey.mockImplementation(async (owner: string) => `key-${owner}`);
    const seen: Array<{ key: string; prompt: string }> = [];
    const release: Array<() => void> = [];
    mocks.googleGenAI.mockImplementation(function ({ apiKey }: { apiKey: string }) {
      return { models: { generateContent: async (input: { contents: Array<{ text?: string }> }) => {
        seen.push({ key: apiKey, prompt: input.contents[0]?.text ?? "" });
        await new Promise<void>((resolve) => release.push(resolve));
        return okImageResponse();
      } } };
    });
    const first = POST(request(validBody({ prompt: "owner a" })));
    const second = POST(request(validBody({ prompt: "owner b" })));
    await vi.waitFor(() => expect(release).toHaveLength(1));
    release[0]!();
    await vi.waitFor(() => expect(release).toHaveLength(2));
    release[1]!();
    expect((await first).status).toBe(200); expect((await second).status).toBe(200);
    expect(seen).toEqual([{ key: "key-owner-a", prompt: "owner a" }, { key: "key-owner-b", prompt: "owner b" }]);
    expect(mocks.persist.mock.calls.map(([input]) => input.userId)).toEqual(["owner-a", "owner-b"]);
  });

  it.each([false, true])("does not dispatch when durable submission registration refuses work (gateway=%s)", async (gateway) => {
    if (gateway) enableGateway();
    const transport = vi.fn(); vi.stubGlobal("fetch", transport);
    mocks.beginSubmission.mockResolvedValueOnce({ response: Response.json({ error: "Already submitted" }, { status: 409 }) });
    expect((await POST(request(validBody({ clientRunId: "same-run" })))).status).toBe(409);
    expect(mocks.generateContent).not.toHaveBeenCalled(); expect(transport).not.toHaveBeenCalled(); expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("refuses a changed browser account before loading model settings or dispatching", async () => {
    const response = await POST(new Request("http://localhost/api/generate", { method: "POST", headers: { "x-kavero-generation-owner": "previous-owner" }, body: JSON.stringify(validBody()) }));
    expect(response.status).toBe(409); expect(mocks.beginSubmission).not.toHaveBeenCalled(); expect(mocks.generateContent).not.toHaveBeenCalled();
  });

});
