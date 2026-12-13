import { afterEach, expect, it, vi } from "vitest";
import { createLibraryQueryCache, clearLibraryCache, setLibraryCacheOwner, readLibrary } from "./library-query-cache";
const caches: ReturnType<typeof createLibraryQueryCache>[] = [];
const make = () => { const value = createLibraryQueryCache(); caches.push(value); return value; };
afterEach(() => { for (const cache of caches) cache.clear(); caches.length = 0; clearLibraryCache(); vi.useRealTimers(); });
it("deduplicates concurrent reads and reuses fresh pages, with separate owners/search/cursors", async () => {
  const cache = make(), read = vi.fn(async () => ({ items: ["summary"] }));
  await Promise.all([cache.read("a", "prompts", ["search", null], read), cache.read("a", "prompts", ["search", null], read)]);
  await cache.read("a", "prompts", ["search", null], read); expect(read).toHaveBeenCalledOnce();
  await cache.read("b", "prompts", ["search", null], read);
  await cache.read("a", "prompts", ["another search", null], read);
  await cache.read("a", "prompts", ["search", "next cursor"], read);
  expect(read).toHaveBeenCalledTimes(4);
});
it("refreshes only on a read after 60 seconds and expires unused data after two minutes", async () => {
  vi.useFakeTimers(); const cache = make(), read = vi.fn(async () => "data");
  await cache.read("a", "designs", [null], read);
  await vi.advanceTimersByTimeAsync(60_001); expect(read).toHaveBeenCalledOnce();
  await cache.read("a", "designs", [null], read); expect(read).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(120_001); expect(cache.client.getQueryCache().getAll()).toHaveLength(0);
});
it("does not automatically retry errors or refetch on focus/reconnect", async () => {
  const cache = make(), read = vi.fn(async () => { throw new Error("offline"); });
  await expect(cache.read("a", "designs", [null], read)).rejects.toThrow("offline");
  window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("online"));
  await Promise.resolve(); expect(read).toHaveBeenCalledOnce();
  expect(cache.client.getDefaultOptions().mutations?.retry).toBe(false);
});
it("invalidates every affected page without refreshing unrelated resources/owners", async () => {
  const cache = make(), read = vi.fn(async () => "summary");
  await cache.read("a", "designs", [null], read); await cache.read("a", "designs", ["next"], read);
  await cache.read("a", "templates", [], read); await cache.read("b", "designs", [null], read);
  cache.invalidate("a", "designs");
  expect(read).toHaveBeenCalledTimes(4);
  await cache.read("a", "templates", [], read); await cache.read("b", "designs", [null], read);
  expect(read).toHaveBeenCalledTimes(4);
  await cache.read("a", "designs", [null], read); await cache.read("a", "designs", ["next"], read);
  expect(read).toHaveBeenCalledTimes(6);
});
it.each(["clear", "invalidate"] as const)("cancels transport and fences ignored late results on %s", async action => {
  const cache = make(); let release!: (value: string) => void, signal!: AbortSignal;
  const pending = cache.read("a", "designs", [null], async s => { signal = s; return new Promise<string>(resolve => { release = resolve; }); });
  const rejected = expect(pending).rejects.toBeDefined();
  if (action === "clear") cache.clear(); else cache.invalidate("a", "designs");
  expect(signal.aborted).toBe(true); release("old private data"); await rejected;
  expect(cache.client.getQueryCache().getAll()).toHaveLength(0);
});
it("guards even a fresh cache hit delivered after account reset", async () => {
  const cache = make(); await cache.read("a", "designs", [null], async () => "private");
  const pending = cache.read("a", "designs", [null], async () => "unused");
  cache.clear(); await expect(pending).rejects.toThrow("superseded");
});
it("does not cache unverified or anonymous callers and clears on same-account reauthentication", async () => {
  const read = vi.fn(async () => "data");
  await readLibrary("a", "designs", [null], read); await readLibrary("a", "designs", [null], read);
  expect(read).toHaveBeenCalledTimes(2);
  setLibraryCacheOwner("a"); await readLibrary("a", "designs", [null], read); await readLibrary("a", "designs", [null], read);
  expect(read).toHaveBeenCalledTimes(3);
  clearLibraryCache(); setLibraryCacheOwner("a"); await readLibrary("a", "designs", [null], read);
  expect(read).toHaveBeenCalledTimes(4);
});
