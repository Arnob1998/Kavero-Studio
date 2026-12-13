import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCanvasDraft, getRecoverableCanvasDrafts, markCanvasDraftSynced, saveCanvasDraft } from "./drafts";

// Small request/transaction fixture; browser IndexedDB durability remains manual QA.
beforeEach(() => {
  const records = new Map();
  const db = {
    close: vi.fn(),
    transaction: () => {
      const tx: any = {};
      tx.objectStore = () => ({
        index: () => ({ getAll: () => {
          const request: any = {};
          queueMicrotask(() => { request.result = [...records.values()]; request.onsuccess?.(); });
          return request;
        } }),
        get: (key: string) => {
          const request: any = {};
          queueMicrotask(() => { request.result = records.get(key); request.onsuccess?.(); });
          return request;
        },
        put: (draft: { key: string }) => {
          records.set(draft.key, structuredClone(draft));
          const request: any = {};
          queueMicrotask(() => { request.result = draft.key; request.onsuccess?.(); });
          return request;
        },
      });
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
  };
  vi.stubGlobal("indexedDB", {
    open: () => {
      const request: any = { result: db };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  });
  vi.stubGlobal("IDBKeyRange", { only: (value: unknown) => value });
});

afterEach(() => vi.unstubAllGlobals());

const input = { ownerId: "owner-a", baseUpdatedAt: "v1", baseDesignUpdatedAt: "d1", designId: "design", pageId: "page", width: 100, height: 100 };

describe("draft acknowledgements", () => {
  it("offers only dirty drafts belonging to the requested owner and design", async () => {
    await saveCanvasDraft({ ...input, writerId: "old-session", canvasJson: "mine" });
    await saveCanvasDraft({ ...input, ownerId: "owner-b", writerId: "other", canvasJson: "private" });
    await saveCanvasDraft({ ...input, designId: "another-design", writerId: "other-design", canvasJson: "elsewhere" });
    await saveCanvasDraft({ ...input, writerId: "saved-session", canvasJson: "saved" });
    await markCanvasDraftSynced("design", "page", "saved", "owner-a", { writerId: "saved-session", previous: "v1", saved: "v2" });
    expect((await getRecoverableCanvasDrafts("design", "owner-a")).map(d => d.writerId)).toEqual(["old-session"]);
    expect(await getRecoverableCanvasDrafts("design")).toEqual([]);
  });
  it("preserves B after a delayed acknowledgement of A and a fresh read", async () => {
    await saveCanvasDraft({ ...input, canvasJson: "A" });
    await saveCanvasDraft({ ...input, canvasJson: "B" });
    await markCanvasDraftSynced("design", "page", "A", "owner-a", undefined, 123);
    expect(await getCanvasDraft("design", "page", "owner-a")).toMatchObject({ canvasJson: "B", dirty: true, cloudSyncedAt: null });
    await markCanvasDraftSynced("design", "page", "B", "owner-a", undefined, 456);
    expect(await getCanvasDraft("design", "page", "owner-a")).toMatchObject({ canvasJson: "B", dirty: false, cloudSyncedAt: 456 });
  });

  it("does not acknowledge another design or a missing draft", async () => {
    await saveCanvasDraft({ ...input, canvasJson: "A" });
    await markCanvasDraftSynced("other-design", "page", "A", "owner-a");
    expect(await getCanvasDraft("other-design", "page", "owner-a")).toBeUndefined();
    expect(await getCanvasDraft("design", "page", "owner-a")).toMatchObject({ dirty: true });
  });

  it("does not restore or acknowledge another owner's draft", async () => {
    await saveCanvasDraft({ ...input, canvasJson: "private" });
    expect(await getCanvasDraft("design", "page", "owner-b")).toBeUndefined();
    expect(await getCanvasDraft("design", "page")).toBeUndefined();
    await markCanvasDraftSynced("design", "page", "private", "owner-b");
    expect(await getCanvasDraft("design", "page", "owner-a")).toMatchObject({ dirty: true });
  });

  it("advances the base of newer edits without acknowledging them", async () => {
    await saveCanvasDraft({ ...input, canvasJson: "B" });
    await markCanvasDraftSynced("design", "page", "A", "owner-a", { previous: "v1", saved: "v2" });
    expect(await getCanvasDraft("design", "page", "owner-a")).toMatchObject({ dirty: true, baseUpdatedAt: "v2" });
  });

  it("keeps separate recovery branches for two tabs of the same account", async () => {
    await saveCanvasDraft({ ...input, writerId: "tab-a", canvasJson: "A" });
    await saveCanvasDraft({ ...input, writerId: "tab-b", canvasJson: "B" });
    await markCanvasDraftSynced("design", "page", "A", "owner-a", { writerId: "tab-a", previous: "v1", saved: "v2" });
    expect(await getCanvasDraft("design", "page", "owner-a", "tab-a")).toMatchObject({ dirty: false, baseUpdatedAt: "v2" });
    expect(await getCanvasDraft("design", "page", "owner-a", "tab-b")).toMatchObject({ dirty: true, baseUpdatedAt: "v1", canvasJson: "B" });
  });

  it("reports unavailable local storage", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await expect(markCanvasDraftSynced("design", "page", "A", "owner-a")).rejects.toThrow("IndexedDB is not available.");
  });
});
