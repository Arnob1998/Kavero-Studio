// @vitest-environment node
import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { enqueueGeneration } from "./generation-queue";
import { startGenerationWorker } from "./generation-worker";
import type { GenerateRequestInput } from "./generate-request";

const mocks = vi.hoisted(() => ({ snapshot: vi.fn(), execute: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../persistence/save-storage", () => ({ snapshotSaveDestination: mocks.snapshot }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mocks }));
vi.mock("./execute-generation", () => ({ loadImageModelSelection: async () => ({}), executeGeneration: mocks.execute }));

it("passes the original queue destination only to persistence after an account switch", async () => {
  const original = { providerId: "google-drive", driveAccountId: "original", folderId: "first" };
  mocks.snapshot.mockResolvedValueOnce(original).mockResolvedValue({ ...original, driveAccountId: "another" });
  mocks.rpc.mockResolvedValueOnce({ data: "job" });
  const input = { prompt: "tree", count: 1, clientRunId: "stable" } as GenerateRequestInput;
  expect((await enqueueGeneration("owner", input)).status).toBe(202);
  const job = { id: "job", owner_id: "owner", payload: mocks.rpc.mock.calls[0][1].p_payload };
  const claim = (data: unknown[]) => ({ abortSignal: async () => ({ data }) });
  mocks.rpc.mockReturnValueOnce(claim([job])).mockReturnValue(claim([]));
  const query = {
    update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), abortSignal: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: { cancel_requested: false } }),
  };
  mocks.from.mockReturnValue(query);
  mocks.execute.mockResolvedValue(Response.json({ images: [] }));
  vi.useFakeTimers();
  try {
    startGenerationWorker();
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.execute).toHaveBeenCalledOnce();
    const [request, owner, , , destination] = mocks.execute.mock.calls[0];
    expect(owner).toBe("owner");
    expect(destination).toEqual(original);
    expect(await request.json()).toEqual(input);
    expect(mocks.snapshot).toHaveBeenCalledOnce();
    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({ state: "partial", payload: null }));
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { kaveroQueueStarted?: boolean }).kaveroQueueStarted;
  }
});

it.each(["current", "stale runner", "different owner"])("scopes worker progress and completion to the original claim (%s)", async scenario => {
  vi.resetAllMocks();
  const job = { id: "job", owner_id: "owner", payload: JSON.stringify({ count: 1, prompt: "tree" }) };
  const claim = (data: unknown[]) => ({ abortSignal: async () => ({ data }) });
  mocks.rpc.mockReturnValueOnce(claim([job])).mockReturnValue(claim([]));
  const writes: Request[] = [];
  const admin = createClient("https://fixture.invalid", "fixture", {
    global: { fetch: async (url, init) => {
      const req = new Request(url, init);
      writes.push(req);
      if (new URL(req.url).searchParams.has("select")) {
        return Response.json(scenario === "stale runner" ? [] : [{ cancel_requested: false }]);
      }
      return new Response(null, { status: 204 });
    } },
  });
  mocks.from.mockImplementation(admin.from.bind(admin));
  mocks.execute.mockImplementation(async (_request, _owner, _selection, saving) => {
    await saving();
    return Response.json({
      images: [{ id: "a", variant: 1, dataUrl: "draft" }],
      saveRecovery: { ownerId: scenario === "different owner" ? "other" : "owner", batchId: "batch", outputs: [] },
    });
  });
  vi.useFakeTimers();
  try {
    startGenerationWorker();
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.execute).toHaveBeenCalledTimes(scenario === "stale runner" ? 0 : 1);
    const runner = mocks.rpc.mock.calls[0][1].p_runner;
    expect(writes).toHaveLength(scenario === "stale runner" ? 2 : 3);
    for (const write of writes) {
      expect(write.method).toBe("PATCH");
      expect(Object.fromEntries(new URL(write.url).searchParams)).toMatchObject({
        id: "eq.job", owner_id: "eq.owner", runner: `eq.${runner}`, finished_at: "is.null",
      });
    }
    const final = await writes.at(-1)!.json();
    if (scenario === "current") {
      expect(final).toMatchObject({ state: "partial", batch_id: "batch" });
    } else {
      expect(final.state).toBe("interrupted");
      expect(final).not.toHaveProperty("result");
    }
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { kaveroQueueStarted?: boolean }).kaveroQueueStarted;
  }
});
