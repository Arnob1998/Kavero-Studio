import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const store = vi.hoisted(() => ({ load: vi.fn(), retain: vi.fn(), forget: vi.fn() }));
vi.mock("../persistence/submission-store", () => ({ loadSubmissions: store.load, retainSubmission: store.retain, forgetSubmission: store.forget }));
import { useGenerationSubmissions } from "./use-generation-submissions";
const row = { ownerId: "a", clientRunId: "original-id", createdAt: "2026-12-13", kind: "generation" };
const body = { clientRunId: "original-id", count: 1 };
beforeEach(() => { vi.resetAllMocks(); store.load.mockResolvedValue([row]); store.retain.mockResolvedValue(undefined); store.forget.mockResolvedValue(undefined); vi.stubGlobal("fetch", vi.fn(async () => Response.json({ images: [{ variant: 1 }] }))); });
afterEach(() => vi.unstubAllGlobals());
it.each([
  { ids: ["a"], complete: false },
  { ids: ["a", "a"], complete: false },
  { ids: ["a", "other"], complete: false },
  { ids: ["b", "a"], complete: true },
])("requires complete receipt coverage for $ids", async ({ ids, complete }) => {
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, vi.fn()));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    images: [{ id: "a", variant: 1 }, { id: "b", variant: 2 }],
    saveRecovery: { ownerId: "a", batchId: "batch", outputs: ids.map((outputId, i) =>
      ({ outputId, imageId: "image-" + i, state: "saved" })) },
  }));
  await act(async () => { await hook.result.current.submit({ ...body, count: 2 }, "generation", "a"); });
  expect(store.forget).toHaveBeenCalledTimes(complete ? 1 : 0);
});
it("retains identity before one POST and never replays a lost response", async () => {
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, vi.fn()));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(1));
  vi.mocked(fetch).mockRejectedValueOnce(new Error("connection lost"));
  await act(async () => { await expect(hook.result.current.submit(body, "generation", "a")).rejects.toThrow("connection lost"); });
  expect(store.retain).toHaveBeenCalledWith(expect.objectContaining({ ownerId: "a", clientRunId: "original-id" }));
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/generate", expect.objectContaining({ method: "POST", headers: expect.objectContaining({ "x-kavero-generation-owner": "a" }) }));
  expect(store.forget).not.toHaveBeenCalled();
});
it("fails before paid work if identity storage fails or the original account changed", async () => {
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, vi.fn()));
  store.retain.mockRejectedValueOnce(new Error("storage full"));
  await act(async () => { await expect(hook.result.current.submit(body, "edit", "a")).rejects.toThrow("storage full"); });
  await expect(hook.result.current.submit(body, "edit", "previous-owner")).rejects.toThrow("Verify"); expect(fetch).not.toHaveBeenCalled();
});
it("does not submit twice while an earlier request is retaining its identity", async () => {
  let release!: () => void; store.retain.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, vi.fn()));
  let first!: ReturnType<typeof hook.result.current.submit>;
  await act(async () => { first = hook.result.current.submit(body, "generation", "a"); await expect(hook.result.current.submit(body, "generation", "a")).rejects.toThrow("already in progress"); release(); await first; });
  expect(fetch).toHaveBeenCalledOnce();
});
it("checks status with GET only and retains original identity after missing/unavailable status", async () => {
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, vi.fn()));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "No confirmed submission" }, { status: 404 }));
  await act(() => hook.result.current.check("original-id"));
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("clientRunId=original-id"), expect.not.objectContaining({ method: "POST" }));
  expect(hook.result.current.error).toBe("No confirmed submission"); expect(store.forget).not.toHaveBeenCalled();
});
it("discards late response/status data after account switching", async () => {
  let finish!: (response: Response) => void; vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const hook = renderHook(({ owner }) => useGenerationSubmissions(owner, () => true, vi.fn()), { initialProps: { owner: "a" } });
  let check!: Promise<void>; act(() => { check = hook.result.current.check("original-id"); });
  hook.rerender({ owner: "b" });
  await act(async () => { finish(Response.json({ ownerId: "a", clientRunId: "original-id", run: { prompt: "private" } })); await check; });
  expect(hook.result.current.records).toEqual([]); expect(hook.result.current.statuses).toEqual({});
});
it("uses a new caller ID only for an explicit new submission", async () => {
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, vi.fn()));
  await act(async () => { await hook.result.current.submit(body, "generation", "a"); await hook.result.current.submit({ ...body, clientRunId: "deliberate-new-id" }, "generation", "a"); });
  expect(vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)).clientRunId)).toEqual(["original-id", "deliberate-new-id"]);
});

it("recovers readable saved bytes through GET only when another original is unavailable", async () => {
  const restore = vi.fn();
  const status = { ownerId: "a", clientRunId: "original-id", submissionId: "batch", variants: [{ variant: 1, state: "received" }],
    outputs: [{ imageId: "image", outputId: "output", variant: 1, mimeType: "image/png", state: "saved", contentUrl: "/api/gallery/images/image/content" }, { imageId: "missing", outputId: "missing", variant: 2, mimeType: "image/png", state: "saved", contentUrl: "/api/gallery/images/missing/content" }],
    run: { id: "batch", prompt: "Original prompt", model: "model", modelLabel: "Model", settings: {}, warnings: [], createdAt: "2026-12-13", referenceImages: [], text: "", kind: "image" } };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(status)).mockResolvedValueOnce({ ok: true, blob: async () => new Blob([new Uint8Array([1,2,3])], { type: "image/png" }) } as Response).mockResolvedValueOnce(new Response("missing", { status: 404 }));
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, restore));
  await act(() => hook.result.current.check("original-id"));
  await act(() => hook.result.current.recover("original-id"));
  expect(restore).toHaveBeenCalledWith(expect.objectContaining({ ownerId: "a", images: [expect.objectContaining({ id: "output", dataUrl: "data:image/png;base64,AQID" })] }));
  expect(vi.mocked(fetch).mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
});
it("does not deliver a paid request's late response to another account", async () => {
  let finish!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const hook = renderHook(({ owner }) => useGenerationSubmissions(owner, () => true, vi.fn()), { initialProps: { owner: "a" } });
  let response!: ReturnType<typeof hook.result.current.submit>;
  act(() => { response = hook.result.current.submit(body, "generation", "a"); });
  const rejected = expect(response).rejects.toThrow("account changed");
  await waitFor(() => expect(finish).toBeDefined()); hook.rerender({ owner: "b" });
  await act(async () => { finish(Response.json({ images: [{ id: "private-a", variant: 1 }] })); await rejected; });
  expect(store.forget).not.toHaveBeenCalled();
});

it("forgets a confirmed no-worker rejection without retrying the POST", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ details: { code: "generation-worker-offline" } }, { status: 503 }));
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, vi.fn()));
  await act(async () => {
    const result = await hook.result.current.submit(body, "generation", "a");
    expect(result.response.status).toBe(503);
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(store.forget).toHaveBeenCalledWith("a", "original-id");
  expect(hook.result.current.records).toEqual([]);
  hook.unmount();
});

it("does not discard the submission on a completed queue label alone", async () => {
  const queue = { jobs: [{ state: "completed", client_key: row.clientRunId }] } as unknown as Parameters<typeof useGenerationSubmissions>[3];
  const hook = renderHook(() => useGenerationSubmissions("a", () => true, vi.fn(), queue));
  await waitFor(() => expect(store.load).toHaveBeenCalled());
  await act(async () => {});
  expect(store.forget).not.toHaveBeenCalled();
  expect(hook.result.current.records).toEqual([row]);
});
