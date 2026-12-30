vi.mock("@/modules/model-providers/server/account-evidence", () => ({ resolveRuntime: async () => "gateway-env", receiptStore: vi.fn() }));
import * as evidence from "@/modules/model-providers/server/operation-evidence";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getUser, maybeSingle, save, load, getResolvedModelProviderPreferences, validateSequenceCapabilities } = vi.hoisted(() => ({
  getUser: vi.fn(),
  maybeSingle: vi.fn(),
  save: vi.fn(),
  load: vi.fn(),
  getResolvedModelProviderPreferences: vi.fn(),
  validateSequenceCapabilities: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => {
    const query = { eq: vi.fn(), contains: vi.fn(), order: vi.fn(), limit: vi.fn(), maybeSingle };
    query.eq.mockImplementation(() => query);
    query.contains.mockImplementation(() => query);
    query.order.mockImplementation(() => query);
    query.limit.mockImplementation(() => query);
    return {
      auth: { getUser },
      from: vi.fn(() => ({ select: vi.fn(() => query) })),
    };
  }),
}));

vi.mock("@/modules/model-providers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/model-providers")>()),
  getResolvedModelProviderPreferences,
}));

vi.mock("@/modules/generation/sequence", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/generation/sequence")>()),
  createSupabaseSequenceRepository: vi.fn(() => ({ save, load })),
  validateSequenceCapabilities,
}));

import { GET, POST, PUT } from "./route";

const input = {
  goal: "Create a two-frame launch",
  plannerModelAlias: "kavero-chat-orchestration-default",
  imageModelAlias: "kavero-image-generation-default",
  plannerCallsUsed: 1,
  revision: 2,
  references: [{
    id: "reference-1",
    label: "Product",
    role: "product",
    dataUrl: "data:image/png;base64,QQ==",
    mimeType: "image/png",
    byteSize: 1,
  }],
  plan: {
    title: "Launch",
    sequenceType: "carousel",
    countRationale: "Two beats",
    sharedRules: { style: "Editorial", subject: null, character: null, product: "Same product", palette: null, typography: null, composition: null },
    frames: [
      { id: "frame-1", purpose: "Introduce", prompt: "Hero", referenceIds: ["reference-1"], dependencies: [] },
      { id: "frame-2", purpose: "Use", prompt: "In use", referenceIds: ["reference-1"], dependencies: ["frame-1"] },
    ],
    warnings: [],
    assumptions: [],
  },
};

const render = { ...evidence.standardRender, referenceImages: [{ id: "reference-1", mimeType: "image/png" }] };

function post(body: unknown = input) {
  return new Request("http://localhost/api/sequence/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function put(body: unknown) {
  return new Request("http://localhost/api/sequence/runs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  maybeSingle.mockResolvedValue({ data: { preferences: {} }, error: null });
  getResolvedModelProviderPreferences.mockReturnValue({
    chatOrchestrationModelAlias: input.plannerModelAlias,
    imageGenerationModelAlias: input.imageModelAlias,
  });
  validateSequenceCapabilities.mockReturnValue([]);
  save.mockImplementation(async (record) => ({ status: "saved", record }));
});

// Existing transport and persistence cases assume the deployment passed its probe.
beforeEach(() => {
  const checked = vi.spyOn(evidence, "requireSequenceEvidence").mockReturnValue(null);
  return () => checked.mockRestore();
});

describe("sequence run freeze API", () => {
  it("rejects missing or changed frame inputs before reserving an image call", async () => {
    await POST(post());
    const frozen = save.mock.calls[0][0];
    load.mockResolvedValueOnce(frozen);
    await PUT(put({ action: "start", sequenceId: frozen.id, expectedVersion: 1 }));
    const running = save.mock.calls.at(-1)![0];
    load.mockResolvedValue(running);
    const start = {
      action: "attempt-start", sequenceId: frozen.id, expectedVersion: running.version,
      frameId: "frame-1", attemptId: "66666666-6666-4666-8666-666666666666",
    };
    expect((await PUT(put(start))).status).toBe(400);
    for (const referenceImages of [
      [], [{ id: "other", mimeType: "image/png" }], [{ id: "reference-1", mimeType: "image/jpeg" }],
    ]) {
      const response = await PUT(put({ ...start, render: { ...render, referenceImages } }));
      expect(response.status).toBe(409);
    }
    expect(save).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])("checks frame settings and deployment before counting an attempt (extra planner reference: %s)", async (extraReference) => {
    const references = extraReference
      ? [...input.references, { ...input.references[0], id: "reference-2", label: "Style", role: "style", mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,Qg==" }]
      : input.references;
    await POST(post({ ...input, references }));
    const frozen = save.mock.calls[0][0];
    load.mockResolvedValueOnce(frozen);
    await PUT(put({ action: "start", sequenceId: frozen.id, expectedVersion: 1 }));
    const running = save.mock.calls.at(-1)![0];
    load.mockResolvedValue(running);
    vi.mocked(evidence.requireSequenceEvidence).mockRestore();
    const pins = {
      [input.plannerModelAlias]: { revision: "v1", deployment: "planner" },
      [input.imageModelAlias]: { revision: "v1", deployment: "renderer" },
    };
    vi.stubEnv("KAVERO_MODEL_GATEWAY", "litellm");
    vi.stubEnv("KAVERO_LITELLM_BASE_URL", "http://localhost:4000");
    vi.stubEnv("KAVERO_LITELLM_API_KEY", "fixture");
    vi.stubEnv("KAVERO_LITELLM_ROUTING_SECRET", "x".repeat(43));
    vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify(pins));
    try {
      const frame = { ...render, aspectRatio: "1:1" };
      const receipt = (target: evidence.Target) => {
        const scope = evidence.probeScope(target);
        expect(scope).toBeTruthy();
        return { version: 1, scope, output: "a".repeat(64) };
      };
      const planner = receipt({ alias: input.plannerModelAlias, operation: "plan", references: references.length, types: references.map(item => item.mimeType) });
      const image = (settings: typeof render) => receipt({ alias: input.imageModelAlias, operation: "text-to-image", settings });
      const request = () => PUT(put({
        action: "attempt-start", sequenceId: frozen.id, expectedVersion: running.version, frameId: "frame-1",
        attemptId: "66666666-6666-4666-8666-666666666666", render: frame,
      }));
      vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([planner, image(render)]));
      const missing = await request();
      expect(missing.status).toBe(409);
      expect(await missing.json()).toMatchObject({ code: "verification-required" });
      expect(save).toHaveBeenCalledTimes(2);

      vi.stubEnv("KAVERO_MODEL_EVIDENCE", JSON.stringify([planner, image(frame)]));
      vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify({ ...pins, [input.imageModelAlias]: { revision: "v2", deployment: "renderer" } }));
      expect((await request()).status).toBe(409);
      expect(save).toHaveBeenCalledTimes(2);
      vi.stubEnv("KAVERO_MODEL_DEPLOYMENTS", JSON.stringify(pins));
      const allowed = await request();
      expect(allowed.status).toBe(200);
      expect((await allowed.json()).sequence.execution.imageCallsUsed).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("authenticates before parsing or persistence", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const response = await POST(new Request("http://localhost/api/sequence/runs", { method: "POST", body: "{" }));
    expect(response.status).toBe(401);
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects invalid dependency graphs before persistence", async () => {
    const response = await POST(post({
      ...input,
      plan: { ...input.plan, frames: input.plan.frames.map((frame, index) => index === 0 ? { ...frame, dependencies: ["frame-2"] } : frame) },
    }));
    expect(response.status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects stale selections and capability drift", async () => {
    getResolvedModelProviderPreferences.mockReturnValueOnce({
      chatOrchestrationModelAlias: "changed",
      imageGenerationModelAlias: input.imageModelAlias,
    });
    expect((await POST(post())).status).toBe(409);
    expect(save).not.toHaveBeenCalled();

    validateSequenceCapabilities.mockReturnValueOnce([{ code: "image-references-unavailable", message: "No references" }]);
    expect((await POST(post())).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it("freezes an owner-scoped approved revision without reference bytes", async () => {
    const response = await POST(post());
    const payload = await response.json();
    expect(response.status).toBe(201);
    expect(payload.sequence).toMatchObject({
      userId: "user-1",
      version: 1,
      execution: { status: "awaiting-approval", plannerCallsUsed: 1, imageCallsUsed: 0 },
      planRevisions: [{ revision: 2, imageModelAlias: input.imageModelAlias, approvedAt: expect.any(String) }],
    });
    expect(payload.sequence.planRevisions[0].references[0].source).not.toHaveProperty("dataUrl");
    expect(save).toHaveBeenCalledWith(expect.any(Object), 0);
  });

  it("loads only through the authenticated owner repository scope", async () => {
    load.mockResolvedValueOnce({ id: "sequence-1", userId: "user-1", version: 2 });
    const response = await GET(new Request("http://localhost/api/sequence/runs?id=sequence-1"));
    expect(response.status).toBe(200);
    expect(load).toHaveBeenCalledWith("sequence-1", "user-1");
  });

  it("checkpoints start with compare-and-swap versions", async () => {
    await POST(post());
    const frozen = save.mock.calls[0][0];
    load.mockResolvedValueOnce(frozen);
    save.mockImplementationOnce(async (record) => ({ status: "saved", record }));
    const response = await PUT(put({
      action: "start",
      sequenceId: frozen.id,
      expectedVersion: 1,
    }));
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.sequence).toMatchObject({ version: 2, execution: { status: "running" } });
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ version: 2 }), 1);
  });

  it("rejects stale checkpoint writers before applying an action", async () => {
    await POST(post());
    const frozen = { ...save.mock.calls[0][0], version: 3 };
    load.mockResolvedValueOnce(frozen);
    const response = await PUT(put({
      action: "start",
      sequenceId: frozen.id,
      expectedVersion: 1,
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ details: { code: "sequence-version-conflict", currentVersion: 3 } });
  });

  it("rejects a changed model selection before a saved run starts", async () => {
    await POST(post());
    const frozen = save.mock.calls[0][0];
    load.mockResolvedValueOnce(frozen);
    getResolvedModelProviderPreferences.mockReturnValueOnce({
      chatOrchestrationModelAlias: input.plannerModelAlias,
      imageGenerationModelAlias: "changed-image-model",
    });
    const response = await PUT(put({ action: "start", sequenceId: frozen.id, expectedVersion: 1 }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ details: { code: "model-selection-stale" } });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("accepts a frame only after its generated image is visible in owner-scoped history", async () => {
    await POST(post());
    const frozen = save.mock.calls[0][0];

    load.mockResolvedValueOnce(frozen);
    await PUT(put({ action: "start", sequenceId: frozen.id, expectedVersion: 1 }));
    const running = save.mock.calls.at(-1)?.[0];

    const attemptId = "33333333-3333-4333-8333-333333333333";
    load.mockResolvedValueOnce(running);
    await PUT(put({ action: "attempt-start", render, sequenceId: frozen.id, expectedVersion: 2, frameId: "frame-1", attemptId }));
    const attempting = save.mock.calls.at(-1)?.[0];

    const generatedImageId = "44444444-4444-4444-8444-444444444444";
    load.mockResolvedValueOnce(attempting);
    const forged = await PUT(put({
      action: "attempt-success", sequenceId: frozen.id, expectedVersion: 3, attemptId, generatedImageId,
      modelAlias: input.imageModelAlias,
      prompt: "Hero\n\nKeep these approved sequence rules:\nstyle: Editorial\nproduct: Same product",
      referenceIds: [], sourceOutputIds: [],
    }));
    expect(forged.status).toBe(409);
    expect(save).toHaveBeenCalledTimes(3);
    load.mockResolvedValueOnce(attempting);
    const generationId = "55555555-5555-4555-8555-555555555555";
    maybeSingle.mockResolvedValueOnce({ data: { id: generatedImageId, generation_id: generationId }, error: null });
    maybeSingle.mockResolvedValueOnce({ data: { settings: { sequenceContext: {
      sequenceId: "other-sequence",
    } } }, error: null });
    const unrelated = await PUT(put({
      action: "attempt-success", sequenceId: frozen.id, expectedVersion: 3, attemptId, generatedImageId,
      modelAlias: input.imageModelAlias,
      prompt: "Hero\n\nKeep these approved sequence rules:\nstyle: Editorial\nproduct: Same product",
      referenceIds: ["reference-1"], sourceOutputIds: [],
    }));
    expect(unrelated.status).toBe(409);
    load.mockResolvedValueOnce(attempting);
    maybeSingle.mockResolvedValueOnce({ data: { id: generatedImageId, generation_id: generationId }, error: null });
    maybeSingle.mockResolvedValueOnce({ data: { settings: { sequenceContext: {
      sequenceId: frozen.id,
      planRevisionId: frozen.planRevisions[0].id,
      frameId: "frame-1",
      framePosition: 1,
      attemptId,
      referenceIds: ["reference-1"],
      sourceOutputIds: [],
    } } }, error: null });
    const response = await PUT(put({
      action: "attempt-success",
      sequenceId: frozen.id,
      expectedVersion: 3,
      attemptId,
      generatedImageId,
      modelAlias: input.imageModelAlias,
      prompt: "Hero\n\nKeep these approved sequence rules:\nstyle: Editorial\nproduct: Same product",
      referenceIds: ["reference-1"],
      sourceOutputIds: [],
    }));
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.sequence).toMatchObject({
      version: 4,
      outputs: [{ generatedImageId, frameId: "frame-1", acceptedAt: expect.any(String) }],
      planRevisions: [{ frames: [expect.objectContaining({ id: "frame-1", status: "accepted" }), expect.any(Object)] }],
    });
  });

  it("reconciles an old interrupted attempt without repeating an unsaved image call", async () => {
    await POST(post());
    const frozen = save.mock.calls[0][0];
    load.mockResolvedValueOnce(frozen);
    await PUT(put({ action: "start", sequenceId: frozen.id, expectedVersion: 1 }));
    const running = save.mock.calls.at(-1)?.[0];
    const attemptId = "66666666-6666-4666-8666-666666666666";
    load.mockResolvedValueOnce(running);
    await PUT(put({ action: "attempt-start", render, sequenceId: frozen.id, expectedVersion: 2, frameId: "frame-1", attemptId }));
    const attempting = save.mock.calls.at(-1)?.[0];
    load.mockResolvedValueOnce({
      ...attempting,
      attempts: attempting.attempts.map((attempt: { startedAt: string }) => ({ ...attempt, startedAt: "2020-01-01T00:00:00.000Z" })),
    });
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    const response = await PUT(put({ action: "recover", sequenceId: frozen.id, expectedVersion: 3 }));
    expect(response.status).toBe(200);
    expect((await response.json()).sequence).toMatchObject({
      execution: { status: "failed", imageCallsUsed: 1 },
      attempts: [{ status: "failed", retryable: false, errorCode: "provider_outcome_unknown" }],
    });
  });
  it.each([false, true])("blocks repeat dispatch and recovers the original frame after failure (cancelled: %s)", async (cancelled) => {
    await POST(post()); const frozen = save.mock.calls[0][0]; load.mockResolvedValueOnce(frozen);
    await PUT(put({ action: "start", sequenceId: frozen.id, expectedVersion: 1 }));
    const running = save.mock.calls.at(-1)?.[0], attemptId = "77777777-7777-4777-8777-777777777777";
    load.mockResolvedValueOnce(running);
    await PUT(put({ action: "attempt-start", render, sequenceId: frozen.id, expectedVersion: 2, frameId: "frame-1", attemptId }));
    let attempting = save.mock.calls.at(-1)?.[0];
    if (cancelled) {
      load.mockResolvedValueOnce(attempting);
      const cancel = await PUT(put({ action: "cancel", sequenceId: frozen.id, expectedVersion: attempting.version }));
      expect(cancel.status).toBe(200);
      attempting = (await cancel.json()).sequence;
    }
    load.mockResolvedValueOnce(attempting);
    const failure = await PUT(put({ action: "attempt-failure", sequenceId: frozen.id, expectedVersion: attempting.version, attemptId, errorCode: "network_error", retryable: true }));
    expect(failure.status).toBe(200); const failed = save.mock.calls.at(-1)?.[0]; expect(failed.attempts[0].retryable).toBe(false);
    load.mockResolvedValueOnce({ ...failed, execution: { ...failed.execution, status: "running" } });
    const repeat = await PUT(put({ action: "attempt-start", render, sequenceId: frozen.id, expectedVersion: failed.version, frameId: "frame-1", attemptId: "88888888-8888-4888-8888-888888888888" }));
    expect(repeat.status).toBe(409);
    load.mockResolvedValueOnce(failed);
    const resume = await PUT(put({ action: "resume", sequenceId: frozen.id, expectedVersion: failed.version }));
    expect(resume.status).toBe(409);
    expect(failed.execution.status).toBe(cancelled ? "cancelled" : "failed");
    load.mockResolvedValueOnce(failed);
    const restart = await PUT(put({ action: "start", sequenceId: frozen.id, expectedVersion: failed.version }));
    expect(restart.status).toBe(409);
    const beforeRecovery = save.mock.calls.length;
    load.mockResolvedValueOnce(failed);
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    const missing = await PUT(put({ action: "recover", sequenceId: frozen.id, expectedVersion: failed.version }));
    expect(missing.status).toBe(409);
    expect(save).toHaveBeenCalledTimes(beforeRecovery);
    const plan = failed.planRevisions[0];
    load.mockResolvedValueOnce(failed);
    maybeSingle.mockResolvedValueOnce({ data: { id: "saved-run", settings: { sequenceContext: { sequenceId: frozen.id, planRevisionId: plan.id, frameId: "frame-1", framePosition: 1, attemptId, referenceIds: ["reference-1"], sourceOutputIds: [] } } }, error: null });
    maybeSingle.mockResolvedValueOnce({ data: { id: "saved-original-image" }, error: null });
    const recovered = await PUT(put({ action: "recover", sequenceId: frozen.id, expectedVersion: failed.version }));
    expect(recovered.status).toBe(200);
    const restored = (await recovered.json()).sequence;
    expect(restored.execution).toMatchObject({ status: cancelled ? "cancelled" : "running", nextFrameId: "frame-2" });
    expect(restored.version).toBe(failed.version + 1);
    expect(restored.execution.imageCallsUsed).toBe(1); expect(restored.outputs[0].generatedImageId).toBe("saved-original-image");
    expect(restored.attempts).toHaveLength(1); expect(restored.attempts[0]).toMatchObject({ id: attemptId, status: "succeeded" });
    load.mockResolvedValueOnce(restored);
    const duplicate = await PUT(put({ action: "recover", sequenceId: frozen.id, expectedVersion: restored.version }));
    expect(duplicate.status).toBe(409);
    expect(save).toHaveBeenCalledTimes(beforeRecovery + 1);
  });

});
