// @vitest-environment node
import { expect, it, vi } from "vitest";
import sharp from "sharp";
import { probeManaged } from "./managed-probe";
import { requireEvidence, standardRender } from "@/modules/model-providers/server/operation-evidence";

it("allows only the probed gateway operation, model version and settings", async () => {
  const alias = "kavero-image-generation-default";
  const target = { alias, operation: "text-to-image" as const, settings: standardRender };
  const pin = { revision: "v1", deployment: "fixture" };
  vi.stubEnv("KAVERO_MODEL_GATEWAY", "litellm");
  vi.stubEnv("KAVERO_LITELLM_BASE_URL", "http://localhost:4000");
  vi.stubEnv("KAVERO_LITELLM_API_KEY", "fixture");
  vi.stubEnv("KAVERO_LITELLM_ROUTING_SECRET", "x".repeat(43));
  vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify({ [alias]: pin }));
  const png = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "red" } })
    .composite([{ input: Buffer.from('<svg width="64" height="64"><rect width="32" height="32"/></svg>') }])
    .png()
    .toBuffer();
  const send = vi.fn(async (_url: string, init: RequestInit) => {
    expect(JSON.parse(String(init.body)).model).toBe(alias);
    return Response.json({
      choices: [
        {
          message: {
            content: "",
            images: [{ image_url: { url: "data:image/png;base64," + png.toString("base64") } }],
          },
        },
      ],
    });
  });
  vi.stubGlobal("fetch", send);
  try {
    const receipt = await probeManaged(target, 0.05, async () => true);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([receipt]));
    expect(send).toHaveBeenCalledTimes(1);
    expect(requireEvidence(target, "gateway-env")).toBeNull();
    expect(requireEvidence(target, "user-byok")?.status).toBe(409);
    for (const change of [
      { imageSize: "2K" },
      { referenceImages: [{}] },
      { count: 2 },
      { thinking: "deep" },
    ]) {
      expect(requireEvidence({ ...target, settings: { ...standardRender, ...change } })?.status).toBe(409);
    }
    vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify({ [alias]: { ...pin, deployment: "new" } }));
    expect(requireEvidence(target)?.status).toBe(409);
    expect(send).toHaveBeenCalledTimes(1);
    const fresh = await probeManaged(target, 0.05, async () => true);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([receipt, fresh]));
    expect(requireEvidence(target)).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
    vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify({ [alias]: { ...pin, revision: "v2" } }));
    expect(requireEvidence(target)?.status).toBe(409);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("checks schema output and requested frame count without granting image input or rendering", async () => {
  const alias = "kavero-chat-orchestration-default";
  const target = { alias, operation: "plan" as const, references: 0 };
  const draft = {
    title: "Launch story",
    sequenceType: "carousel",
    countRationale: "Two frames introduce and demonstrate the product.",
    sharedRules: {
      style: "Editorial",
      subject: null,
      character: null,
      product: "Same product",
      palette: null,
      typography: null,
      composition: null,
    },
    frames: [
      { id: "frame-1", purpose: "Introduce", prompt: "Product hero", referenceIds: [], dependencies: [] },
      {
        id: "frame-2",
        purpose: "Demonstrate",
        prompt: "Product in use",
        referenceIds: [],
        dependencies: ["frame-1"],
      },
    ],
    warnings: ["Consistency is assisted."],
    assumptions: [],
  };
  vi.stubEnv("KAVERO_MODEL_GATEWAY", "litellm");
  vi.stubEnv("KAVERO_LITELLM_BASE_URL", "http://localhost:4000");
  vi.stubEnv("KAVERO_LITELLM_API_KEY", "fixture");
  vi.stubEnv("KAVERO_LITELLM_ROUTING_SECRET", "x".repeat(43));
  vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify({ [alias]: { revision: "v1", deployment: "blue" } }));
  const reply = (data: unknown) =>
    Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });
  const send = vi
    .fn()
    .mockResolvedValueOnce(reply({ success: true }))
    .mockResolvedValueOnce(
      reply({ ...draft, frames: [...draft.frames, { ...draft.frames[0], id: "frame-3" }] }),
    )
    .mockResolvedValueOnce(reply(draft));
  vi.stubGlobal("fetch", send);
  try {
    const probe = () => probeManaged(target, 0.05, async () => true);
    await expect(probe()).rejects.toThrow();
    await expect(probe()).rejects.toThrow();
    const receipt = await probe();
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([receipt]));
    expect(requireEvidence(target, "gateway-env")).toBeNull();
    expect(requireEvidence({ ...target, references: 1 })?.status).toBe(409);
    const withImage = { ...target, references: 1 };
    send.mockResolvedValueOnce(reply(draft));
    await expect(probeManaged(withImage, 0.05, async () => true)).rejects.toThrow();
    send.mockImplementationOnce(async (_url, init) => {
      const url = JSON.parse(init.body).messages[0].content[1].image_url.url;
      const pixels = await sharp(Buffer.from(url.split(",")[1], "base64"))
        .removeAlpha()
        .raw()
        .toBuffer();
      const names = ["", "blue", "green", "cyan", "red", "magenta", "yellow"];
      const title = Array.from({ length: 6 }, (_, i) => {
        const at = ((Math.floor(i / 3) * 384 + 100) * 1024 + (i % 3) * 340 + 100) * 3;
        return names[
          (pixels[at] > 128 ? 4 : 0) + (pixels[at + 1] > 128 ? 2 : 0) + (pixels[at + 2] > 128 ? 1 : 0)
        ];
      }).join(" ");
      return reply({ ...draft, title });
    });
    const imageReceipt = await probeManaged(withImage, 0.05, async () => true);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([imageReceipt]));
    expect(requireEvidence(withImage)).toBeNull();
    expect(requireEvidence({ ...withImage, types: ["image/jpeg"] })?.status).toBe(409);
    const segmentation = { ...withImage, segment: true };
    expect(requireEvidence(segmentation)?.status).toBe(409);
    send.mockResolvedValueOnce(reply(draft));
    await expect(probeManaged(segmentation, 0.05, async () => true)).rejects.toThrow();
    send.mockImplementationOnce(async (_url, init) => {
      const url = JSON.parse(init.body).messages[0].content[1].image_url.url;
      const pixels = await sharp(Buffer.from(url.split(",")[1], "base64"))
        .removeAlpha()
        .raw()
        .toBuffer();
      const names = ["", "blue", "green", "cyan", "red", "magenta", "yellow"];
      const label = names[(pixels[0] > 128 ? 4 : 0) + (pixels[1] > 128 ? 2 : 0) + (pixels[2] > 128 ? 1 : 0)];
      return reply({
        segments: [
          {
            id: "tile",
            label,
            category: "objects",
            location: "upper left",
            visualIdentity: label,
            description: "first tile",
            isolationPrompt: "Keep the first tile",
          },
        ],
      });
    });
    const segmentReceipt = await probeManaged(segmentation, 0.05, async () => true);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([segmentReceipt]));
    expect(requireEvidence(segmentation)).toBeNull();
    expect(requireEvidence(withImage)?.status).toBe(409);
    expect(requireEvidence({ alias, operation: "text-to-image", settings: standardRender })?.status).toBe(
      409,
    );
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("checks every Canvas variant, its shape, and the exact requested count", async () => {
  const alias = "kavero-image-generation-default";
  const target = {
    alias,
    operation: "text-to-image" as const,
    settings: { ...standardRender, count: 4, schema: "canvas", aspectRatio: "16:9" },
  };
  vi.stubEnv("KAVERO_MODEL_GATEWAY", "litellm");
  vi.stubEnv("KAVERO_LITELLM_BASE_URL", "http://localhost:4000");
  vi.stubEnv("KAVERO_LITELLM_API_KEY", "fixture");
  vi.stubEnv("KAVERO_LITELLM_ROUTING_SECRET", "x".repeat(43));
  vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify({ [alias]: { revision: "v1", deployment: "blue" } }));
  let canvasBackground = "red";
  const send = vi.fn(async () => {
    const png = await sharp({
      create: { width: 1376, height: 768, channels: 3, background: canvasBackground },
    })
      .composite([
        { input: Buffer.from('<svg width="384" height="384"><rect width="300" height="300"/></svg>') },
      ])
      .png()
      .toBuffer();
    return Response.json({
      choices: [
        {
          message: {
            content: "",
            images: [{ image_url: { url: "data:image/png;base64," + png.toString("base64") } }],
          },
        },
      ],
    });
  });
  vi.stubGlobal("fetch", send);
  try {
    const receipt = await probeManaged(target, 0.12, async () => true);
    expect(send).toHaveBeenCalledTimes(4);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([receipt]));
    expect(requireEvidence(target)).toBeNull();
    expect(requireEvidence({ ...target, settings: { ...target.settings, count: 8 } })?.status).toBe(409);
    const cutout = { ...target, settings: { ...target.settings, schema: "canvas-white", count: 1 } };
    await expect(probeManaged(cutout, 0.03, async () => true)).rejects.toThrow();
    canvasBackground = "white";
    const checked = await probeManaged(cutout, 0.03, async () => true);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([checked]));
    expect(requireEvidence(cutout)).toBeNull();
    expect(
      requireEvidence({ ...cutout, settings: { ...cutout.settings, schema: "canvas-black" } })?.status,
    ).toBe(409);
    await expect(
      probeManaged(
        { ...target, settings: { ...target.settings, aspectRatio: "9:16" } },
        0.12,
        async () => true,
      ),
    ).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("requires the edit to preserve the hidden markers and remove the black stripe", async () => {
  const alias = "kavero-image-generation-default";
  const target = {
    alias,
    operation: "text-to-image" as const,
    settings: { ...standardRender, referenceImages: [{ mimeType: "image/png" }] },
  };
  vi.stubEnv("KAVERO_MODEL_GATEWAY", "litellm");
  vi.stubEnv("KAVERO_LITELLM_BASE_URL", "http://localhost:4000");
  vi.stubEnv("KAVERO_LITELLM_API_KEY", "fixture");
  vi.stubEnv("KAVERO_LITELLM_ROUTING_SECRET", "x".repeat(43));
  vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify({ [alias]: { revision: "v1", deployment: "blue" } }));
  let isolate = false;
  let edit = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const parts = JSON.parse(String(init.body)).messages[0].content;
      const data = parts[1].image_url.url.split(",")[1];
      const image = sharp(Buffer.from(data, "base64")).resize(1024, 1024);
      if (isolate)
        image.composite([
          {
            input: { create: { width: 684, height: 1024, channels: 3, background: "white" } },
            left: 340,
            top: 0,
          },
          {
            input: { create: { width: 340, height: 640, channels: 3, background: "white" } },
            left: 0,
            top: 384,
          },
        ]);
      else if (edit)
        image.composite([
          {
            input: { create: { width: 1024, height: 256, channels: 3, background: "white" } },
            left: 0,
            top: 768,
          },
        ]);
      const url = "data:image/png;base64," + (await image.png().toBuffer()).toString("base64");
      return Response.json({ choices: [{ message: { content: "", images: [{ image_url: { url } }] } }] });
    }),
  );
  try {
    await expect(probeManaged(target, 0.1, async () => true)).rejects.toThrow();
    edit = true;
    const receipt = await probeManaged(target, 0.1, async () => true);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([receipt]));
    expect(requireEvidence(target)).toBeNull();
    expect(requireEvidence({ ...target, settings: standardRender })?.status).toBe(409);
    const isolation = { ...target, settings: { ...target.settings, schema: "auto-segment" } };
    expect(requireEvidence(isolation)?.status).toBe(409);
    await expect(probeManaged(isolation, 0.1, async () => true)).rejects.toThrow();
    isolate = true;
    const mask = await probeManaged(isolation, 0.1, async () => true);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([mask]));
    expect(requireEvidence(isolation)).toBeNull();
    expect(requireEvidence(target)?.status).toBe(409);
    expect(
      requireEvidence({
        ...target,
        settings: { ...standardRender, referenceImages: [{ mimeType: "image/jpeg" }] },
      })?.status,
    ).toBe(409);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("checks OpenAI dimensions and alpha instead of accepting a background parameter echo", async () => {
  const alias = "kavero-image-openai-gpt-image-2";
  const target = {
    alias,
    operation: "text-to-image" as const,
    settings: {
      ...standardRender,
      imageSize: "1536x1024",
      aspectRatio: "3:2",
      thinking: "provider-managed",
      background: "transparent",
    },
  };
  vi.stubEnv("KAVERO_MODEL_GATEWAY", "litellm");
  vi.stubEnv("KAVERO_LITELLM_BASE_URL", "http://localhost:4000");
  vi.stubEnv("KAVERO_LITELLM_API_KEY", "fixture");
  vi.stubEnv("KAVERO_LITELLM_ROUTING_SECRET", "x".repeat(43));
  vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify({ [alias]: { revision: "v1", deployment: "blue" } }));
  let alpha = 1;
  const send = vi.fn(async (_url: string, init: RequestInit) => {
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: alias,
      size: "1536x1024",
      background: "transparent",
    });
    const png = await sharp({
      create: { width: 1536, height: 1024, channels: 4, background: { r: 255, g: 0, b: 0, alpha } },
    })
      .composite([
        {
          input: Buffer.from(
            '<svg width="512" height="512"><rect fill="yellow" width="500" height="500"/></svg>',
          ),
        },
      ])
      .png()
      .toBuffer();
    return Response.json({ background: "transparent", data: [{ b64_json: png.toString("base64") }] });
  });
  vi.stubGlobal("fetch", send);
  try {
    await expect(probeManaged(target, 0.2, async () => true)).rejects.toThrow();
    alpha = 0;
    const receipt = await probeManaged(target, 0.2, async () => true);
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([receipt]));
    expect(requireEvidence(target)).toBeNull();
    expect(requireEvidence({ ...target, settings: { ...target.settings, quality: "high" } })?.status).toBe(
      409,
    );
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("runs direct Gemini against the pinned account and invalidates evidence on key rotation", async () => {
  const alias = "kavero-image-generation-default";
  const target = { alias, operation: "text-to-image" as const, settings: standardRender };
  const runtime = { userId: "owner", source: "direct-gemini" as const, apiKey: "fixture-only" };
  vi.stubEnv("KAVERO_MODEL_GATEWAY", "");
  vi.stubEnv(
    "KAVERO_MODEL_DEPLOYMENTS",
    JSON.stringify({ [alias]: { revision: "v1", deployment: "direct" } }),
  );
  const png = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "red" } })
    .composite([{ input: Buffer.from('<svg width="64" height="64"><rect width="32" height="32"/></svg>') }])
    .png()
    .toBuffer();
  const send = vi.fn(async () =>
    Response.json({
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ inlineData: { mimeType: "image/png", data: png.toString("base64") } }],
          },
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", send);
  try {
    const receipt = await probeManaged(target, 0.2, async () => true, runtime);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(receipt)).not.toContain(runtime.apiKey);
    const { probeScope } = await import("@/modules/model-providers/server/operation-evidence");
    expect(probeScope(target, runtime)).toEqual(receipt.scope);
    expect(probeScope(target, { ...runtime, userId: "other" })).not.toEqual(receipt.scope);
    expect(probeScope(target, { ...runtime, apiKey: "different" })).not.toEqual(receipt.scope);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("uses the actual Azure image deployment and discards proof when it changes", async () => {
  const alias = "kavero-image-azure-gpt-image-2";
  const target = {
    alias,
    operation: "text-to-image" as const,
    settings: { ...standardRender, thinking: "provider-managed", imageSize: "1024x1024" },
  };
  vi.stubEnv("KAVERO_MODEL_GATEWAY", "litellm");
  vi.stubEnv("KAVERO_LITELLM_BASE_URL", "http://localhost:4000");
  vi.stubEnv("KAVERO_LITELLM_API_KEY", "fixture");
  vi.stubEnv("KAVERO_LITELLM_ROUTING_SECRET", "x".repeat(43));
  vi.stubEnv(
    "KAVERO_MODEL_DEPLOYMENTS",
    JSON.stringify({ [alias]: { revision: "v1", deployment: "azure" } }),
  );
  vi.stubEnv("AZURE_IMAGE_API_KEY", "fixture-image-key-012345678901234567890");
  vi.stubEnv("AZURE_IMAGE_API_BASE", "https://images.openai.azure.com");
  vi.stubEnv("AZURE_IMAGE_API_VERSION", "2024-02-01");
  vi.stubEnv("AZURE_IMAGE_DEPLOYMENT_NAME", "blue");
  vi.stubEnv("AZURE_IMAGE_BASE_MODEL", "gpt-image-2");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.user_config?.model_list?.[0]?.litellm_params?.model).toBe("azure/blue");
      const bytes = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "red" } })
        .composite([
          { input: Buffer.from('<svg width="64" height="64"><rect width="32" height="32"/></svg>') },
        ])
        .png()
        .toBuffer();
      return Response.json({ data: [{ b64_json: bytes.toString("base64") }] });
    }),
  );
  try {
    const receipt = await probeManaged(target, 0.05, async () => true);
    expect(JSON.stringify(receipt)).not.toContain("fixture-image-key");
    vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([receipt]));
    expect(requireEvidence(target)).toBeNull();
    vi.stubEnv("AZURE_IMAGE_DEPLOYMENT_NAME", "green");
    expect(requireEvidence(target)?.status).toBe(409);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
