import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCanvasAssets } from "./use-canvas-assets";
const asset = (id: string) => ({ id, original_name: id + ".png", content_type: "image/png", size_bytes: 3,
  public_url: "/api/canvas/assets/" + id, drive_status: "available" as const, created_at: "2026-12-12T00:00:00Z" });
const first = { assets: [asset("A")], nextCursor: "next", usage: { designs: 10, pages: 20, assets: 100, assetBytes: 999 } };
function deferred() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}
afterEach(() => vi.unstubAllGlobals());
describe("asset list pagination", () => {
  it("retains global totals and deduplicates appended pages", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(first))
      .mockResolvedValueOnce(Response.json({ assets: [asset("A"), asset("B")], nextCursor: null }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useCanvasAssets({ includeUsage: true }));
    await waitFor(() => expect(hook.result.current.assets).toHaveLength(1));
    await act(async () => { await hook.result.current.loadMore(); });
    expect(hook.result.current.assets.map((row) => row.id)).toEqual(["A", "B"]);
    expect(hook.result.current.data?.usage?.assets).toBe(100);
    expect(fetcher.mock.calls[1][0]).toBe("/api/canvas/assets?usage=0&cursor=next");
    expect(hook.result.current.hasMore).toBe(false);
  });
  it("prevents overlapping requests and ignores a page superseded by refresh", async () => {
    const pending = deferred();
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(first)).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(Response.json({ assets: [asset("C")], nextCursor: null }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useCanvasAssets());
    await waitFor(() => expect(hook.result.current.hasMore).toBe(true));
    let more!: Promise<void>;
    act(() => { more = hook.result.current.loadMore(); void hook.result.current.loadMore(); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => { await hook.result.current.refresh(); });
    await act(async () => { pending.resolve(Response.json({ assets: [asset("B")], nextCursor: "old" })); await more; });
    expect(hook.result.current.assets.map((row) => row.id)).toEqual(["C"]);
    expect(hook.result.current.hasMore).toBe(false);
  });
  it("retains an upload arriving during an initial read", async () => {
    const pending = deferred();
    vi.stubGlobal("fetch", vi.fn(() => pending.promise));
    const hook = renderHook(() => useCanvasAssets());
    act(() => window.dispatchEvent(new CustomEvent("kavero:canvas-asset-uploaded", { detail: asset("new") })));
    await act(async () => { pending.resolve(Response.json(first)); });
    expect(hook.result.current.assets.map((row) => row.id)).toEqual(["new", "A"]);
  });
  it("keeps a failed page's cursor available for retry", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(first))
      .mockResolvedValueOnce(Response.json({ error: "offline" }, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ assets: [asset("B")], nextCursor: null }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useCanvasAssets());
    await waitFor(() => expect(hook.result.current.hasMore).toBe(true));
    await act(async () => { await hook.result.current.loadMore(); });
    expect(hook.result.current.error).toBe("offline");
    expect(hook.result.current.assets).toHaveLength(1);
    expect(hook.result.current.hasMore).toBe(true);
    await act(async () => { await hook.result.current.loadMore(); });
    expect(hook.result.current.assets).toHaveLength(2);
  });
  it("does not reload when only the error callback identity changes", async () => {
    const fetcher = vi.fn(async () => Response.json({ assets: [], nextCursor: null }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useCanvasAssets({ onError: () => {} }));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    hook.rerender();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("reports malformed responses without replacing the current page", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(first))
      .mockResolvedValueOnce(new Response("<html>offline</html>", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    const hook = renderHook(() => useCanvasAssets());
    await waitFor(() => expect(hook.result.current.hasMore).toBe(true));
    await act(async () => { await hook.result.current.loadMore(); });
    expect(hook.result.current.error).toBe("Unable to load canvas assets.");
    expect(hook.result.current.assets.map((row) => row.id)).toEqual(["A"]);
  });
});
