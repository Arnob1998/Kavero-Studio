import { describe, expect, it, vi } from "vitest";
import { loadPromptLibraryPage, loadPromptPreset, preparePromptReferenceInputs, recoverPreparedPromptReferences } from "./prompt-library";
import type { PromptPreset } from "../types";
import { DEFAULT_PROMPT_ICON } from "../utils/client-helpers";

const summary: PromptPreset = {
  id: "saved", name: "Prompt", prompt: "Draw.", persisted: true,
  thumbnailIcon: DEFAULT_PROMPT_ICON, referencesLoaded: false, referenceImages: [],
};
const images = [{ dataUrl: "data:image/png;base64,AAAA", name: "old.png", mimeType: "image/png", size: 3 }];

describe("on-demand prompt details", () => {
  it("requests full-library search and the matching cursor without embedding query syntax", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => Response.json({ promptTemplates: [], nextCursor: "next" }));
    const page = await loadPromptLibraryPage('literal "%,(query)', "old", fetcher);
    const url = new URL(fetcher.mock.calls[0][0] as string, "http://localhost");
    expect(url.searchParams.get("q")).toBe('literal "%,(query)');
    expect(url.searchParams.get("cursor")).toBe("old");
    expect(page.nextCursor).toBe("next");
  });
  it("distinguishes signed-out lists from list failures", async () => {
    expect((await loadPromptLibraryPage("", undefined, vi.fn(async () => Response.json({}, { status: 401 })))).authenticated).toBe(false);
    await expect(loadPromptLibraryPage("", undefined, vi.fn(async () => Response.json({ error: "offline" }, { status: 500 })))).rejects.toThrow("offline");
  });
  it("loads legacy image bytes only when requested", async () => {
    const fetcher = vi.fn(async () => Response.json({ promptTemplate: {
      id: summary.id, name: "Prompt", prompt: "Draw.", reference_images: images,
    } }));
    const loaded = await loadPromptPreset(summary, fetcher);
    expect(fetcher).toHaveBeenCalledWith("/api/prompt-templates/saved", { cache: "no-store" });
    expect(loaded.referenceImages).toEqual(images);
    expect(loaded.referencesLoaded).not.toBe(false);
    expect(summary.referenceImages).toEqual([]);
  });
  it("does not fetch built-in or already loaded prompts", async () => {
    const fetcher = vi.fn();
    await loadPromptPreset({ ...summary, referencesLoaded: undefined }, fetcher);
    await loadPromptPreset({ ...summary, persisted: false }, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("refuses incomplete details instead of treating images as an empty edit", async () => {
    for (const record of [{ id: "saved" }, { id: "wrong", reference_images: [] }]) {
      await expect(loadPromptPreset(summary, vi.fn(async () => Response.json({ promptTemplate: record })))).rejects.toThrow("completely");
    }
  });
  it("keeps the original prompt intact after a failed or expired request", async () => {
    for (const status of [401, 404, 500]) {
      await expect(loadPromptPreset(summary, vi.fn(async () => Response.json({}, { status })))).rejects.toThrow();
    }
    expect(summary.prompt).toBe("Draw.");
    expect(summary.referencesLoaded).toBe(false);
  });

  it("keeps already stored references on their stable owned URL", async () => {
    const fetcher = vi.fn();
    const stored = {
      assetId: "11111111-1111-4111-8111-111111111111",
      src: "/api/prompt-references/11111111-1111-4111-8111-111111111111",
      name: "stored.png", mimeType: "image/png" as const, size: 3,
    };
    expect(await preparePromptReferenceInputs([stored], fetcher)).toEqual([stored]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("reads built-in sources in the browser before the save request", async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    const fetcher = vi.fn(async () => ({ ok: true, blob: async () => blob }) as Response);
    const result = await preparePromptReferenceInputs([{ src: "/built-in.png", name: "built-in.png", mimeType: "image/png", size: 3 }], fetcher);
    expect(result[0].dataUrl).toBe("data:image/png;base64,AQID");
    expect(result[0].src).toBeUndefined();
  });
  it("keeps pending upload identity and the original bytes for a later save attempt", () => {
    const original = images as Parameters<typeof recoverPreparedPromptReferences>[0];
    const assetId = "11111111-1111-4111-8111-111111111111";
    const reference = { ...original[0], dataUrl: undefined, assetId, src: `/api/prompt-references/${assetId}` };
    const result = recoverPreparedPromptReferences(original, [{ index: 0, pending: true, reference }]);
    expect(result[0]).toEqual({ ...original[0], assetId });
    expect(result[0].dataUrl).toBeDefined();
  });
  it("merges successful upload receipts without discarding failed images", () => {
    const original = images as Parameters<typeof recoverPreparedPromptReferences>[0];
    const reference = { ...original[0], dataUrl: undefined, assetId: "11111111-1111-4111-8111-111111111111", src: "/api/prompt-references/11111111-1111-4111-8111-111111111111" };
    const result = recoverPreparedPromptReferences([...original, ...original], [{ index: 0, reference }]);
    expect(result[0]).toEqual(reference);
    expect(result[1]).toEqual(original[0]);
    expect(original[0].dataUrl).toBeDefined();
  });
});
