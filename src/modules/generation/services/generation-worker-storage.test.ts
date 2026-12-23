// @vitest-environment node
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
