import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { jobResult, useGenerationQueue } from "./generation-queue";

afterEach(() => vi.unstubAllGlobals());

it("detaches a waiting generation without cancelling or resubmitting it", async () => {
  const fetcher = vi.fn(async () => Response.json({ owner: "a", jobs: [{ id: "job", state: "queued", finished_at: null }] }));
  vi.stubGlobal("fetch", fetcher);
  const hook = renderHook(() => useGenerationQueue("a"));
  await waitFor(() => expect(hook.result.current.jobs).toHaveLength(1));
  let result!: ReturnType<typeof hook.result.current.wait>;
  act(() => { result = hook.result.current.wait("job", "key", true); });
  await act(async () => {
    hook.result.current.detach();
    expect(await result).toBeNull();
  });
  expect(fetcher.mock.calls.every(args => (args as unknown as [string, RequestInit])[1].method === "GET")).toBe(true);
  hook.unmount();
});

it("clears jobs and rejects a pending result on account change", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ owner: "a", jobs: [{ id: "job", state: "queued" }] })));
  const hook = renderHook(({ owner }) => useGenerationQueue(owner), { initialProps: { owner: "a" } });
  await waitFor(() => expect(hook.result.current.jobs).toHaveLength(1));
  let result!: ReturnType<typeof hook.result.current.wait>;
  act(() => { result = hook.result.current.wait("job", "key", false); });
  const rejected = expect(result).rejects.toThrow("original account");
  hook.rerender({ owner: "b" });
  await rejected;
  expect(hook.result.current.jobs).toEqual([]);
  hook.unmount();
});

it("rejects mismatched job identity before requesting originals", async () => {
  const fetcher = vi.fn(async () => Response.json({ owner: "a", clientRunId: "different", images: [{ galleryId: "image" }] }));
  vi.stubGlobal("fetch", fetcher);
  await expect(jobResult("a", "job", "key", new AbortController().signal)).rejects.toThrow("unavailable");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("keeps accepted work cancellable while workers are offline and resumes after a new pulse", async () => {
  const job = { id: "accepted", client_key: "key", label: "Tree", state: "queued" as const, finished_at: null, cancel_requested: false };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ owner: "a", jobs: [job], workerAvailable: false }))
    .mockResolvedValueOnce(Response.json({ owner: "a", state: "cancelled" }))
    .mockResolvedValueOnce(Response.json({ owner: "a", jobs: [], workerAvailable: true }));
  vi.stubGlobal("fetch", fetcher);
  const hook = renderHook(() => useGenerationQueue("a"));
  await waitFor(() => expect(hook.result.current.paused).toBe(true));
  expect(hook.result.current.jobs).toEqual([job]);
  await act(async () => { await hook.result.current.act(job, vi.fn()); });
  expect(fetcher).toHaveBeenCalledWith("/api/generation-jobs?id=accepted", expect.objectContaining({ method: "DELETE" }));
  await waitFor(() => expect(hook.result.current.paused).toBe(false));
  expect(hook.result.current.jobs).toEqual([]);
  hook.unmount();
});
