import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/modules/canvas/persistence/editor-api", () => ({ api: vi.fn() }));
import { api } from "@/modules/canvas/persistence/editor-api";
import { listDesigns, listTemplates, createDesign, getDesign, forOwner } from "@/modules/canvas/persistence/designs-repository";
import { loadPromptLibraryPage } from "@/modules/generation/services/prompt-library";
import { clearLibraryCache, invalidateLibrary, setLibraryCacheOwner } from "./library-query-cache";
afterEach(() => { clearLibraryCache(); vi.resetAllMocks(); });
it("measures repeated-navigation GETs: nine uncached list reads become three cached reads", async () => {
  const apiMock = vi.mocked(api); apiMock.mockImplementation(async (_method, path) => (path === "/api/templates" ? [] : { designs: [], nextCursor: null }) as never);
  const prompts = vi.fn(async () => Response.json({ ownerId: "a", promptTemplates: [], nextCursor: null }));
  const visit = () => Promise.all([listDesigns("a"), listTemplates("a"), loadPromptLibraryPage("", undefined, prompts, "a")]);
  for (let i = 0; i < 3; i++) await visit();
  const before = apiMock.mock.calls.length + prompts.mock.calls.length;
  apiMock.mockClear(); prompts.mockClear(); setLibraryCacheOwner("a");
  for (let i = 0; i < 3; i++) await visit();
  const after = apiMock.mock.calls.length + prompts.mock.calls.length;
  expect({ before, after }).toEqual({ before: 9, after: 3 });
  console.log(JSON.stringify({ fixture: "three visits: design, template and prompt first pages; identity verification excluded", beforeGETs: before, afterGETs: after }));
});
it("confirmed design mutations invalidate lists while failed writes keep cache and details remain uncached", async () => {
  setLibraryCacheOwner("a"); const mock = vi.mocked(api); mock.mockResolvedValue({ designs: [], nextCursor: null });
  await listDesigns("a"); await listDesigns("a"); expect(mock).toHaveBeenCalledOnce();
  mock.mockRejectedValueOnce(new Error("write refused")); await expect(createDesign({ name: "new", canvas_json: "{}" }, "a")).rejects.toThrow();
  await listDesigns("a"); expect(mock).toHaveBeenCalledTimes(2);
  await createDesign({ name: "new", canvas_json: "{}" }, "a"); await listDesigns("a"); expect(mock).toHaveBeenCalledTimes(4);
  await getDesign("id", "a"); await getDesign("id", "a"); expect(mock).toHaveBeenCalledTimes(6);
  await forOwner("a").refreshDesigns(); expect(mock).toHaveBeenCalledTimes(7);
});
it("keeps prompt search/cursor keys independent and rejects a mismatched server owner", async () => {
  setLibraryCacheOwner("a"); const fetcher = vi.fn(async () => Response.json({ ownerId: "a", promptTemplates: [], nextCursor: "cursor" }));
  await loadPromptLibraryPage(" trees ", undefined, fetcher, "a"); await loadPromptLibraryPage("trees", undefined, fetcher, "a");
  await loadPromptLibraryPage("trees", "cursor", fetcher, "a"); await loadPromptLibraryPage("water", undefined, fetcher, "a");
  expect(fetcher).toHaveBeenCalledTimes(3);
  await expect(loadPromptLibraryPage("new", undefined, vi.fn(async () => Response.json({ ownerId: "b", promptTemplates: [] })), "a")).rejects.toThrow("account changed");
});
it("invalidates prompt searches and pages after a mutation without evicting design summaries", async () => {
  setLibraryCacheOwner("a");
  vi.mocked(api).mockResolvedValue({ designs: [], nextCursor: null });
  const fetcher = vi.fn(async () => Response.json({ ownerId: "a", promptTemplates: [], nextCursor: "next" }));
  const readPages = () => Promise.all([
    loadPromptLibraryPage("", undefined, fetcher, "a"),
    loadPromptLibraryPage("", "next", fetcher, "a"),
    loadPromptLibraryPage("trees", undefined, fetcher, "a"),
  ]);
  await listDesigns("a");
  await readPages(); await readPages();
  expect(fetcher).toHaveBeenCalledTimes(3);
  invalidateLibrary("a", "prompts");
  await readPages(); await listDesigns("a");
  expect(fetcher).toHaveBeenCalledTimes(6);
  expect(api).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0]).toEqual([
    "/api/prompt-templates", expect.objectContaining({
      headers: { "X-Kavero-Owner": "a" }, signal: expect.any(AbortSignal),
    }),
  ]);
});
