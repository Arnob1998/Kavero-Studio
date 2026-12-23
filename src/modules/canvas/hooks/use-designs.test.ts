import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDesigns } from "./use-designs";
import { api } from "@/modules/canvas/persistence/editor-api";
import { getCanvasDraft, markCanvasDraftSynced, getRecoverableCanvasDrafts } from "@/modules/canvas/state/drafts";
import type { Design, Page } from "@/modules/canvas/types/editor-types";

vi.mock("@/modules/canvas/persistence/editor-api", () => ({ api: vi.fn() }));
vi.mock("@/modules/canvas/state/drafts", () => ({
  getCanvasDraft: vi.fn(async () => undefined),
  markCanvasDraftSynced: vi.fn(async () => undefined),
  advanceCanvasDraftDesignVersion: vi.fn(async () => undefined),
  deleteCanvasDraftsForDesign: vi.fn(async () => undefined),
  saveCanvasDraft: vi.fn(async () => undefined),
  archiveCanvasDraftsForDesign: vi.fn(async () => undefined),
  getRecoverableCanvasDrafts: vi.fn(async () => []),
}));
const apiMock = vi.mocked(api);
const draftMock = vi.mocked(getCanvasDraft);
const ackMock = vi.mocked(markCanvasDraftSynced);
const stamp = (n: number) => `2026-12-12T00:00:${String(n).padStart(2, "0")}.000Z`;
const canvas = (value: string) => JSON.stringify({ value });
const makeDesign = (id = "design-1"): Design => ({
  id, name: id, canvas_json: canvas("server"), width: 1080, height: 1080,
  thumbnail_url: null, created_at: stamp(0), updated_at: stamp(0),
});
const makePage = (id = "page-1", designId = "design-1"): Page => ({
  id, design_id: designId, title: id, canvas_json: canvas("server"),
  sort_order: 0, created_at: stamp(0), updated_at: stamp(0),
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function server() {
  const designs = new Map(["design-1", "design-2"].map((id) => [id, makeDesign(id)]));
  const pages = new Map([["page-1", makePage()], ["page-2", makePage("page-2", "design-2")]]);
  const responses: unknown[] = [];
  let clock = 0;
  let user = "owner-a";
  const handle = async (method: string, path: string, body?: unknown, owner?: string, _signal?: AbortSignal): Promise<unknown> => {
    if (owner !== user) throw Object.assign(new Error("Unauthorized"), { status: 401 });
    const data = (body ?? {}) as Record<string, unknown>;
    if (path === "/api/templates") return [];
    if (path === "/canvas/api/designs") {
      if (method === "GET") return { designs: [...designs.values()], nextCursor: null };
      const created = makeDesign("new-design");
      Object.assign(created, data);
      designs.set(created.id, created);
      return created;
    }
    const id = path.split("/").at(-1)!;
    if (path.startsWith("/canvas/api/designs/") && !path.endsWith("/pages")) {
      const d = designs.get(id)!;
      if (method === "GET") return { ...d, pages: [...pages.values()].filter((p) => p.design_id === id) };
      if (method === "DELETE") { designs.delete(id); return { ok: true }; }
      if (d.updated_at !== data.expected_updated_at) throw Object.assign(new Error("Conflict"), { status: 409 });
      const { expected_updated_at: _version, return_receipt, touch: _touch, ...changes } = data;
      Object.assign(d, changes, { updated_at: stamp(++clock) });
      return return_receipt ? { id: d.id, updated_at: d.updated_at } : d;
    }
    if (path.endsWith("/duplicate") || path.endsWith("/pages")) {
      const original = path.endsWith("/duplicate") ? pages.get(path.split("/").at(-2)!)! : undefined;
      const copied = makePage("new-page", original?.design_id ?? path.split("/").at(-2));
      Object.assign(copied, data);
      pages.set(copied.id, copied);
      return copied;
    }
    const p = pages.get(id)!;
    if (method === "DELETE") { pages.delete(id); return { ok: true }; }
    if (!p || p.updated_at !== data.expected_updated_at) throw Object.assign(new Error("Conflict"), { status: 409 });
    const { expected_updated_at: _version, return_receipt, ...changes } = data;
    Object.assign(p, changes, { updated_at: stamp(++clock) });
    return return_receipt ? { id: p.id, updated_at: p.updated_at } : p;
  };
  apiMock.mockImplementation(async (...args) => {
    const response = structuredClone(await handle(...args));
    if (args[0] === "PUT") responses.push(response);
    return response as never;
  });
  return { designs, pages, handle, responses, setUser: (id: string) => { user = id; } };
}
async function editor(owner = "owner-a") {
  const snapshots = new Map<string, string>();
  const read = (id: string) => snapshots.get(id) ?? "{}";
  const size = { width: 1080, height: 1080 };
  const onError = vi.fn();
  const hook = renderHook(({ account }) => useDesigns(read, true, () => size, onError, account), {
    initialProps: { account: owner },
  });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await act(async () => { await hook.result.current.loadDesign("design-1"); });
  const edit = (value: string, id = "page-1") => {
    snapshots.set(id, canvas(value));
    act(() => hook.result.current.updatePageDraft(id, canvas(value)));
  };
  return { ...hook, edit, snapshots, size, onError };
}
beforeEach(() => { vi.resetAllMocks(); draftMock.mockResolvedValue(undefined); vi.mocked(getRecoverableCanvasDrafts).mockResolvedValue([]); });

describe("canvas recovery and concurrent requests", () => {
  it("offers another session's draft without automatically adopting it and restores only the chosen writer", async () => {
    server();
    const draft = { key: "owner-a:design-1:page-1:old-session", ownerId: "owner-a", writerId: "old-session", designId: "design-1", pageId: "page-1",
      baseUpdatedAt: stamp(0), baseDesignUpdatedAt: stamp(0), canvasJson: canvas("restart-recovery"), width: 1080, height: 1080, updatedAt: 123, dirty: true, cloudSyncedAt: null };
    vi.mocked(getRecoverableCanvasDrafts).mockResolvedValue([draft]);
    draftMock.mockImplementation(async (_design, _page, _owner, writer) => writer === "old-session" ? draft : undefined);
    const h = await editor();
    expect(h.result.current.pages[0].canvas_json).toBe(canvas("server"));
    expect(h.result.current.recoverableDrafts).toEqual([{ writerId: "old-session", updatedAt: 123 }]);
    expect(h.result.current.unsynced).toBe(false);
    await act(async () => { await h.result.current.loadDesign("design-1", { recoverWriterId: "old-session" }); });
    expect(h.result.current.pages[0].canvas_json).toBe(canvas("restart-recovery"));
    expect(h.result.current.unsynced).toBe(true);
    expect(h.result.current.conflict).toBe(false);
  });
  it("loads design summary pages while fetching full content only on open", async () => {
    const s = server();
    const gate = deferred<unknown>();
    apiMock.mockImplementation(async (method, path, body, owner) => {
      if (path === "/canvas/api/designs" && method === "GET") return { designs: [makeDesign()], nextCursor: "next" } as never;
      if (path === "/canvas/api/designs?cursor=next") return gate.promise as never;
      return structuredClone(await s.handle(method, path, body, owner)) as never;
    });
    const h = await editor();
    expect(h.result.current.designs[0]).not.toHaveProperty("canvas_json");
    expect(h.result.current.pages[0].canvas_json).toBe(canvas("server"));
    let more!: Promise<void>;
    act(() => { more = h.result.current.loadMoreDesigns(); void h.result.current.loadMoreDesigns(); });
    expect(apiMock.mock.calls.filter(([, path]) => path.includes("?cursor"))).toHaveLength(1);
    await act(async () => { gate.resolve({ designs: [makeDesign(), makeDesign("design-2")], nextCursor: null }); await more; });
    expect(h.result.current.designs.map((row) => row.id)).toEqual(["design-1", "design-2"]);
    expect(h.result.current.nextDesignCursor).toBeNull();
    expect(h.result.current.designs.every((row) => !("canvas_json" in row))).toBe(true);
  });
  it("rejects an old account's delayed design page", async () => {
    const gate = deferred<unknown>();
    apiMock.mockImplementation(async (method, path, _body, owner) => {
      if (path === "/api/templates") return [] as never;
      if (path.includes("?cursor")) return gate.promise as never;
      return { designs: [{ ...makeDesign(), name: owner }], nextCursor: "next" } as never;
    });
    const read = () => "{}";
    const hook = renderHook(({ owner }) => useDesigns(read, true, undefined, undefined, owner), { initialProps: { owner: "owner-a" } });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    let more!: Promise<void>;
    act(() => { more = hook.result.current.loadMoreDesigns(); });
    hook.rerender({ owner: "owner-b" });
    await waitFor(() => expect(hook.result.current.designs[0]?.name).toBe("owner-b"));
    await act(async () => { gate.resolve({ designs: [makeDesign("private-old")], nextCursor: null }); await more; });
    expect(hook.result.current.designs.map((row) => row.id)).toEqual(["design-1"]);
    expect(hook.result.current.designs[0].name).toBe("owner-b");
  });
  it("does not write an idle design or content reverted to the saved version", async () => {
    server();
    const h = await editor();
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock).not.toHaveBeenCalled();
    h.edit("temporary");
    h.edit("server");
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock).not.toHaveBeenCalled();
    expect(h.result.current.unsynced).toBe(false);
  });

  it("writes only one changed page with a small receipt in a ten-page design", async () => {
    const s = server();
    const largeJson = canvas("x".repeat(100 * 1024));
    for (let index = 1; index <= 10; index++) {
      s.pages.set("page-" + index, { ...makePage("page-" + index), sort_order: index - 1, canvas_json: largeJson });
    }
    s.designs.get("design-1")!.canvas_json = largeJson;
    const byteSize = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
    const baselineBytes = [...s.pages.values()].filter((p) => p.design_id === "design-1")
      .reduce((total, p) => total + byteSize(p), byteSize(s.designs.get("design-1")));
    const h = await editor();
    h.edit("y".repeat(100 * 1024), "page-10");
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock.mock.calls.map(([method, path]) => [method, path])).toEqual([
      ["PUT", "/api/pages/page-10"], ["PUT", "/canvas/api/designs/design-1"],
    ]);
    expect(apiMock.mock.calls[1][2]).toEqual({ touch: true, expected_updated_at: stamp(0), return_receipt: true });
    const receiptBytes = s.responses.reduce<number>((total, value) => total + byteSize(value), 0);
    expect(receiptBytes).toBeLessThan(150);
    expect(baselineBytes).toBeGreaterThan(1024 * 1024);
    expect(h.result.current.unsynced).toBe(false);
    expect(s.designs.get("design-1")?.updated_at).not.toBe(stamp(0));
    process.stdout.write(JSON.stringify({ fixture: "ten pages, 100 KiB each, edit page ten", beforeWrites: 11, afterWrites: 2, beforeResponseBytes: baselineBytes, afterResponseBytes: receiptBytes }) + "\n");
  });

  it("keeps the first-page mirror compatible without rewriting it on later saves", async () => {
    const s = server();
    const h = await editor();
    h.edit("first-page");
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock.mock.calls.filter(([method]) => method === "PUT")).toHaveLength(2);
    expect(s.designs.get("design-1")?.canvas_json).toBe(canvas("first-page"));
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("retries only the remaining page and pending mirror after partial failure", async () => {
    const s = server();
    s.pages.set("extra", { ...makePage("extra"), sort_order: 1 });
    const h = await editor();
    h.edit("A");
    h.edit("B", "extra");
    let fail = true;
    apiMock.mockImplementation(async (...args) => {
      if (args[0] === "PUT" && args[1] === "/api/pages/extra" && fail) {
        fail = false;
        throw new Error("offline");
      }
      return structuredClone(await s.handle(...args)) as never;
    });
    await act(async () => { await h.result.current.saveDesign(); });
    expect(h.result.current.unsynced).toBe(true);
    expect(s.pages.get("page-1")?.canvas_json).toBe(canvas("A"));
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock.mock.calls.map(([, path]) => path)).toEqual(["/api/pages/extra", "/canvas/api/designs/design-1"]);
    expect(h.result.current.unsynced).toBe(false);
  });

  it("retries a failed mirror without resending acknowledged pages", async () => {
    const s = server();
    const h = await editor();
    h.edit("A");
    let fail = true;
    apiMock.mockImplementation(async (...args) => {
      if (args[0] === "PUT" && args[1] === "/canvas/api/designs/design-1" && fail) {
        fail = false;
        throw new Error("offline");
      }
      return structuredClone(await s.handle(...args)) as never;
    });
    await act(async () => { await h.result.current.saveDesign(); });
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock.mock.calls.map(([, path]) => path)).toEqual(["/canvas/api/designs/design-1"]);
    expect(h.result.current.unsynced).toBe(false);
  });

  it("sends only dimensions when the canvas is resized", async () => {
    const s = server();
    const h = await editor();
    h.size.width = 1200;
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock.mock.calls).toEqual([["PUT", "/canvas/api/designs/design-1", {
      width: 1200, height: 1080, expected_updated_at: stamp(0), return_receipt: true,
    }, "owner-a"]]);
    expect(s.designs.get("design-1")?.width).toBe(1200);
  });

  it("retries a failed activity update without resending a later page", async () => {
    const s = server();
    s.pages.set("extra", { ...makePage("extra"), sort_order: 1 });
    const h = await editor();
    h.edit("A", "extra");
    let fail = true;
    apiMock.mockImplementation(async (...args) => {
      if (args[0] === "PUT" && args[1] === "/canvas/api/designs/design-1" && fail) {
        fail = false;
        throw new Error("offline");
      }
      return structuredClone(await s.handle(...args)) as never;
    });
    await act(async () => { await h.result.current.saveDesign(); });
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock.mock.calls.map(([, path]) => path)).toEqual(["/canvas/api/designs/design-1"]);
    expect(h.result.current.unsynced).toBe(false);
  });

  it("keeps B when a delayed save of A completes, including the design mirror", async () => {
    const s = server();
    const gate = deferred<unknown>();
    apiMock.mockImplementation(async (...args) => {
      if (args[0] === "PUT" && args[1] === "/api/pages/page-1") await gate.promise;
      return structuredClone(await s.handle(...args)) as never;
    });
    const h = await editor();
    h.edit("A");
    let pending!: Promise<void>;
    act(() => { pending = h.result.current.saveDesign(); });
    h.edit("B");
    await act(async () => { gate.resolve(null); await pending; });
    expect(h.result.current.pages[0].canvas_json).toBe(canvas("B"));
    expect(h.result.current.unsynced).toBe(true);
    expect(s.designs.get("design-1")?.canvas_json).toBe(canvas("A"));
    expect(ackMock).toHaveBeenCalledWith("design-1", "page-1", canvas("A"), "owner-a", expect.any(Object));
  });

  it("does not reactivate the original design after switching during a pending save", async () => {
    const s = server();
    const gate = deferred<unknown>();
    apiMock.mockImplementation(async (...args) => {
      if (args[0] === "PUT" && args[1] === "/api/pages/page-1") await gate.promise;
      return structuredClone(await s.handle(...args)) as never;
    });
    const h = await editor();
    h.edit("A");
    let pending!: Promise<void>;
    act(() => { pending = h.result.current.saveDesign(); });
    await act(async () => { await h.result.current.loadDesign("design-2"); });
    await act(async () => { gate.resolve(null); await pending; });
    expect(h.result.current.activeDesign?.id).toBe("design-2");
    expect(s.designs.get("design-1")?.canvas_json).toBe(canvas("server"));
  });

  it("serializes two overlapping saves and submits the newer snapshot afterwards", async () => {
    const s = server();
    const gate = deferred<unknown>();
    let calls = 0;
    apiMock.mockImplementation(async (...args) => {
      if (args[0] === "PUT" && args[1] === "/api/pages/page-1" && ++calls === 1) await gate.promise;
      return structuredClone(await s.handle(...args)) as never;
    });
    const h = await editor();
    h.edit("A");
    let first!: Promise<void>, second!: Promise<void>;
    act(() => { first = h.result.current.saveDesign(); });
    h.edit("B");
    act(() => { second = h.result.current.saveDesign(); });
    await act(async () => { gate.resolve(null); await Promise.all([first, second]); });
    expect(h.result.current.conflict).toBe(false);
    expect(s.pages.get("page-1")?.canvas_json).toBe(canvas("B"));
    expect(h.result.current.unsynced).toBe(false);
  });

  it("keeps a stale tab's local copy while rejecting its overwrite", async () => {
    const s = server();
    const first = await editor();
    const second = await editor();
    first.edit("winner");
    await act(async () => { await first.result.current.saveDesign(); });
    second.edit("recover-me");
    await act(async () => { await second.result.current.saveDesign(); });
    expect(second.result.current.conflict).toBe(true);
    expect(second.result.current.pages[0].canvas_json).toBe(canvas("recover-me"));
    expect(s.pages.get("page-1")?.canvas_json).toBe(canvas("winner"));
    const count = apiMock.mock.calls.length;
    await act(async () => { await second.result.current.saveDesign(); });
    expect(apiMock.mock.calls).toHaveLength(count);
  });

  it("restores owner drafts and dimensions and flags a changed server baseline", async () => {
    server();
    draftMock.mockResolvedValue({
      key: "owner-a:design-1:page-1", ownerId: "owner-a", writerId: "default", designId: "design-1", pageId: "page-1",
      baseUpdatedAt: stamp(3), baseDesignUpdatedAt: stamp(0), canvasJson: canvas("draft"),
      width: 1200, height: 628, updatedAt: 1, dirty: true, cloudSyncedAt: null,
    });
    const h = await editor();
    expect(draftMock).toHaveBeenCalledWith("design-1", "page-1", "owner-a", undefined, undefined);
    expect(h.result.current.pages[0].canvas_json).toBe(canvas("draft"));
    expect(h.result.current.activeDesign).toMatchObject({ width: 1200, height: 628 });
    expect(h.result.current.conflict).toBe(true);
    await act(async () => { await h.result.current.loadDesign("design-1", { serverOnly: true }); });
    expect(h.result.current.pages[0].canvas_json).toBe(canvas("server"));
    expect(h.result.current.conflict).toBe(false);
  });

  it("finishes design activity after reloading a draft whose page was already saved", async () => {
    server();
    draftMock.mockResolvedValue({
      key: "draft", ownerId: "owner-a", writerId: "default", designId: "design-1", pageId: "page-1",
      baseUpdatedAt: stamp(0), baseDesignUpdatedAt: stamp(0), canvasJson: canvas("server"),
      width: 1080, height: 1080, updatedAt: 1, dirty: true, cloudSyncedAt: null,
    });
    const h = await editor();
    apiMock.mockClear();
    await act(async () => { await h.result.current.saveDesign(); });
    expect(apiMock.mock.calls.map(([, path]) => path)).toEqual(["/canvas/api/designs/design-1"]);
    expect(h.result.current.unsynced).toBe(false);
  });

  it("clears workspace state on an account switch and binds writes to the original owner", async () => {
    const s = server();
    const h = await editor();
    h.edit("private");
    s.setUser("owner-b");
    await act(async () => { await h.result.current.saveDesign(); });
    expect(h.result.current.error).toBe("Unauthorized");
    expect(s.pages.get("page-1")?.canvas_json).toBe(canvas("server"));
    h.rerender({ account: "owner-b" });
    await waitFor(() => expect(h.result.current.loading).toBe(false));
    expect(h.result.current.pages).toEqual([]);
    expect(h.result.current.activeDesign).toBeNull();
  });

  it("keeps recovery warnings visible after a failed local read", async () => {
    server();
    draftMock.mockRejectedValue(new Error("blocked"));
    const h = await editor();
    expect(h.result.current.storageError).toContain("unavailable");
    act(() => h.result.current.clearError());
    expect(h.result.current.storageError).toContain("unavailable");
  });

  it("retries unsaved work when connectivity returns", async () => {
    const s = server();
    const h = await editor();
    h.edit("offline");
    apiMock.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { await h.result.current.saveDesign(); });
    expect(h.result.current.unsynced).toBe(true);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(h.result.current.unsynced).toBe(false));
    expect(s.pages.get("page-1")?.canvas_json).toBe(canvas("offline"));
  });

  it("does not duplicate an outdated page when pre-save fails", async () => {
    server();
    const h = await editor();
    h.edit("latest");
    apiMock.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { await h.result.current.duplicatePage("page-1"); });
    expect(apiMock.mock.calls.some(([m, p]) => m === "POST" && p.endsWith("/duplicate"))).toBe(false);
    expect(h.result.current.unsynced).toBe(true);
  });

  it("duplicates the current local snapshot and preserves the source", async () => {
    const s = server();
    const h = await editor();
    h.edit("latest");
    await act(async () => { await h.result.current.duplicatePage("page-1"); });
    expect(s.pages.get("new-page")?.canvas_json).toBe(canvas("latest"));
    expect(h.result.current.activePageId).toBe("new-page");
    const postIndex = apiMock.mock.calls.findIndex(([method, url]) => method === "POST" && url.endsWith("/duplicate"));
    expect(apiMock.mock.calls.slice(postIndex + 1)).toContainEqual([
      "PUT", "/canvas/api/designs/design-1",
      expect.objectContaining({ touch: true, return_receipt: true }), "owner-a",
    ]);
    expect(h.result.current.unsynced).toBe(false);
  });

  it("fences a delayed page operation after switching designs", async () => {
    const s = server();
    const gate = deferred<unknown>();
    apiMock.mockImplementation(async (...args) => {
      if (args[0] === "POST") await gate.promise;
      return structuredClone(await s.handle(...args)) as never;
    });
    const h = await editor();
    let changing!: Promise<void>;
    act(() => { changing = h.result.current.addPage(); });
    await waitFor(() => expect(apiMock.mock.calls.some(([m]) => m === "POST")).toBe(true));
    await act(async () => { await h.result.current.loadDesign("design-2"); });
    await act(async () => { gate.resolve(null); await changing; });
    expect(h.result.current.pages.map((p) => p.id)).toEqual(["page-2"]);
  });

  const template = {
    id: "template", name: "Template", category: "social", canvas_json: "{}", width: 500, height: 500, sort_order: 0, thumbnail_url: null,
  };
  const createCalls = () => apiMock.mock.calls.filter(([method, path]) => method === "POST" && path === "/canvas/api/designs");

  it.each([true, false])("guards simultaneous blank and template creation (template first: %s)", async (fromTemplate) => {
    server();
    const h = await editor();
    const gate = deferred<Design>();
    apiMock.mockImplementationOnce(() => gate.promise as never);
    await act(async () => {
      const first = fromTemplate ? h.result.current.createFromTemplate(template) : h.result.current.createDesign();
      const second = h.result.current.createDesign();
      const third = h.result.current.createFromTemplate(template);
      gate.resolve(makeDesign("new"));
      expect(await Promise.all([first, second, third])).toEqual(["new", undefined, undefined]);
    });
    expect(createCalls()).toHaveLength(1);
    expect(h.result.current.activeIdRef.current).toBe(fromTemplate ? "design-1" : "new");
  });

  it("refreshes after a lost acknowledgement, blocking new creates until the read settles", async () => {
    const s = server();
    const h = await editor();
    const gate = deferred<unknown>();
    apiMock.mockImplementation(async (...args) => {
      const result = await s.handle(...args);
      if (args[0] === "POST") throw new TypeError("Connection lost");
      await gate.promise;
      return result as never;
    });
    let first!: Promise<string | undefined>;
    act(() => { first = h.result.current.createDesign(); });
    await waitFor(() => expect(h.result.current.loadingMoreDesigns).toBe(true));
    await act(async () => {
      expect(await h.result.current.createFromTemplate(template)).toBeUndefined();
      gate.resolve(null);
      expect(await first).toBeUndefined();
    });
    expect(createCalls()).toHaveLength(1);
    expect(h.result.current.designs.map(row => row.id)).toContain("new-design");
    expect(h.result.current.activeIdRef.current).toBe("design-1");
    expect(h.onError).toHaveBeenCalledWith(expect.stringContaining("Check your recent designs"));
  });

  it("preserves the list when refresh fails and permits a later manual attempt", async () => {
    server();
    const h = await editor();
    const original = h.result.current.designs;
    apiMock.mockRejectedValueOnce(new SyntaxError("Incomplete response")).mockRejectedValueOnce(new Error("Offline"));
    await act(async () => { await h.result.current.createFromTemplate(template); });
    expect(h.result.current.designs).toEqual(original);
    expect(h.onError).toHaveBeenCalledWith(expect.stringContaining("Reload and check"));
    expect(createCalls()).toHaveLength(1);
    await act(async () => { expect(await h.result.current.createDesign()).toBe("new-design"); });
    expect(createCalls()).toHaveLength(2);
  });

  it.each([{ status: 429 }, { status: 503, rejectedBeforeWrite: true }])("preserves a confirmed rejection without refreshing (%o)", async details => {
    server();
    const h = await editor();
    apiMock.mockClear().mockRejectedValueOnce(Object.assign(new Error("Request rejected"), details));
    await act(async () => { await h.result.current.createDesign(); });
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(h.onError).toHaveBeenCalledWith("Request rejected");
  });

  it("ignores late recovery after switching accounts and allows the new owner to create", async () => {
    const s = server();
    const h = await editor();
    const gate = deferred<unknown>();
    apiMock.mockRejectedValueOnce(new TypeError("Lost")).mockImplementationOnce(() => gate.promise as never);
    let first!: Promise<string | undefined>;
    act(() => { first = h.result.current.createDesign(); });
    await waitFor(() => expect(h.result.current.loadingMoreDesigns).toBe(true));
    s.setUser("owner-b");
    h.rerender({ account: "owner-b" });
    await waitFor(() => expect(h.result.current.loading).toBe(false));
    await act(async () => {
      expect(await h.result.current.createDesign()).toBe("new-design");
      gate.resolve({ designs: [makeDesign("old-private")], nextCursor: null });
      await first;
    });
    expect(h.result.current.designs.map(row => row.id)).not.toContain("old-private");
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("creates a design and keeps template creation separate from activation", async () => {
    server();
    const h = await editor();
    let id: string | undefined;
    await act(async () => { id = await h.result.current.createDesign(); });
    expect(id).toBe("new-design");
    expect(h.result.current.activeIdRef.current).toBe("new-design");
    await act(async () => { await h.result.current.createFromTemplate({
      id: "template", name: "Template", category: "social", canvas_json: "{}", width: 500, height: 500, sort_order: 0, thumbnail_url: null,
    }); });
    expect(h.result.current.activeIdRef.current).toBe("new-design");
  });

  it("saves page and design names with expected versions", async () => {
    const s = server();
    const h = await editor();
    await act(async () => { await h.result.current.renameDesign("design-1", "Poster"); });
    await act(async () => { await h.result.current.renamePage("page-1", "Cover"); });
    expect(s.designs.get("design-1")?.name).toBe("Poster");
    expect(h.result.current.pages[0].title).toBe("Cover");
  });

  it("keeps later dimension changes pending after an older save", async () => {
    const s = server();
    const gate = deferred<unknown>();
    apiMock.mockImplementation(async (...args) => {
      if (args[0] === "PUT" && args[1] === "/api/pages/page-1") await gate.promise;
      return structuredClone(await s.handle(...args)) as never;
    });
    const h = await editor();
    h.edit("A");
    let pending!: Promise<void>;
    act(() => { pending = h.result.current.saveDesign(); });
    h.size.width = 1400;
    await act(async () => { gate.resolve(null); await pending; });
    expect(h.result.current.unsynced).toBe(true);
    expect(s.designs.get("design-1")?.width).toBe(1080);
  });
});
