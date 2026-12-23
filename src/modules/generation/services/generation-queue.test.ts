// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { queueLimits } from "./queue-config";
import { enqueueGeneration, reconcileOutputs } from "./generation-queue";
import type { GenerateRequestInput } from "./generate-request";
import type { GenerateApiResponse } from "../types";

vi.mock("server-only", () => ({}));
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("rejects invalid concurrency and caps the owner limit at global capacity", () => {
  vi.stubEnv("KAVERO_QUEUE_CONCURRENCY", "2");
  vi.stubEnv("KAVERO_QUEUE_PER_OWNER", "3");
  expect(queueLimits()).toEqual({ global: 2, perOwner: 2 });
  vi.stubEnv("KAVERO_QUEUE_CONCURRENCY", "0");
  expect(queueLimits).toThrow();
});

it("returns a receipt only after a confirmed write and never replays uncertain writes", async () => {
  const input = { prompt: "tree", clientRunId: "key" } as GenerateRequestInput;
  for (const [message, status] of [["queue-full", 429], ["job-conflict", 409], ["lost", 503]]) {
    rpc.mockResolvedValueOnce({ error: { message } });
    expect((await enqueueGeneration("owner", input)).status).toBe(status);
  }
  rpc.mockResolvedValueOnce({ data: "job" });
  const receipt = await enqueueGeneration("owner", input);
  expect(receipt.status).toBe(202);
  expect(await receipt.json()).toEqual({ jobId: "job", owner: "owner" });
  expect(rpc).toHaveBeenCalledTimes(4);
});

it("drops deleted bytes and replaces successfully retried bytes with a Gallery ID", async () => {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), data: [{ id: "one", state: "saved" }] };
  const admin = { from: () => query } as unknown as Parameters<typeof reconcileOutputs>[0];
  const body = {
    images: [{ id: "a", dataUrl: "unsaved" }, { id: "b", dataUrl: "removed" }],
    saveRecovery: { ownerId: "owner", batchId: "batch", outputs: [
      { outputId: "a", imageId: "one", state: "failed" }, { outputId: "b", imageId: "two", state: "failed" },
    ] },
  } as GenerateApiResponse;
  expect(await reconcileOutputs(admin, "other", body)).toBe(false);
  expect(await reconcileOutputs(admin, "owner", body)).toBe(true);
  expect(body.images).toEqual([{ id: "a", galleryId: "one", dataUrl: "" }]);
});

it("distinguishes an offline rejection from a lost queue receipt", async () => {
  rpc.mockResolvedValueOnce({ error: { message: "generation-worker-offline" } });
  const response = await enqueueGeneration("owner", { clientRunId: "new", prompt: "test" } as GenerateRequestInput);
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ details: { code: "generation-worker-offline" } });
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("pins only the server destination and preserves the same request hash across a switch", async () => {
  const storage = await import("../persistence/save-storage");
  const snapshot = vi.spyOn(storage, "snapshotSaveDestination");
  const drive = { providerId: "google-drive", folderId: "original", driveAccountId: "account" } as const;
  snapshot.mockResolvedValueOnce(drive).mockResolvedValueOnce(null);
  rpc.mockResolvedValue({ data: "job" });
  const input = { clientRunId: "stable", prompt: "tree" } as GenerateRequestInput;
  await enqueueGeneration("owner", input);
  await enqueueGeneration("owner", input);
  expect(JSON.parse(rpc.mock.calls[0][1].p_payload).saveDestination).toEqual(drive);
  expect(JSON.parse(rpc.mock.calls[1][1].p_payload).saveDestination).toBeNull();
  expect(rpc.mock.calls[0][1].p_hash).toBe(rpc.mock.calls[1][1].p_hash);
  snapshot.mockRestore();
});
