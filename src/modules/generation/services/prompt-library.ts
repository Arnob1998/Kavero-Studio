import { readLibrary } from "@/modules/shared/library-query-cache";
import type { PresetReferenceImage, PromptPreset, PromptTemplateRecord } from "../types";
import { promptTemplateToPreset, readFileAsDataUrl, isSupportedImageMimeType } from "../utils/client-helpers";
import { maxPromptReferenceImageBytes } from "@/modules/templates/prompt-template-limits";

export async function loadPromptLibraryPage(search = "", cursor?: string, fetcher: typeof fetch = fetch, ownerId?: string) {
  return readLibrary(ownerId, "prompts", [search.trim(), cursor ?? null], async signal => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (cursor) params.set("cursor", cursor);
    const response = await fetcher("/api/prompt-templates" + (params.size ? "?" + params.toString() : ""), { cache: "no-store", ...(signal ? { signal } : {}), ...(ownerId ? { headers: { "X-Kavero-Owner": ownerId } } : {}) });
    if (response.status === 401) return { promptTemplates: [] as PromptTemplateRecord[], nextCursor: null, authenticated: false };
    const payload = await response.json().catch(() => null) as { promptTemplates?: PromptTemplateRecord[]; nextCursor?: string | null; error?: string; ownerId?: string } | null;
    if (!response.ok || !payload || !Array.isArray(payload.promptTemplates)) throw new Error(payload?.error ?? "Unable to load saved prompts.");
    if (ownerId && payload.ownerId !== ownerId) throw new Error("Prompt library account changed.");
    return { promptTemplates: payload.promptTemplates, nextCursor: payload.nextCursor ?? null, authenticated: true };
  });
}

export async function loadPromptPreset(preset: PromptPreset, fetcher: typeof fetch = fetch, ownerId?: string): Promise<PromptPreset> {
  if (!preset.persisted || preset.referencesLoaded !== false) return preset;
  const response = await fetcher(`/api/prompt-templates/${encodeURIComponent(preset.id)}`, { cache: "no-store", ...(ownerId ? { headers: { "X-Kavero-Owner": ownerId } } : {}) });
  if (!response.ok) {
    throw new Error(response.status === 401 ? "Sign in to load this prompt." : "Unable to load this prompt's images. Your saved prompt has not changed.");
  }
  const payload = await response.json() as { promptTemplate?: PromptTemplateRecord };
  if (!payload.promptTemplate || payload.promptTemplate.id !== preset.id
    || (payload.promptTemplate.reference_images !== null && !Array.isArray(payload.promptTemplate.reference_images))) {
    throw new Error("The prompt could not be loaded completely. Try again before editing.");
  }
  return promptTemplateToPreset(payload.promptTemplate);
}

export async function preparePromptReferenceInputs(images: PresetReferenceImage[], fetcher: typeof fetch = fetch) {
  return Promise.all(images.map(async (image): Promise<PresetReferenceImage> => {
    if (image.dataUrl || image.assetId || image.src?.match(/^\/api\/prompt-references\/[a-f0-9-]{36}$/i)) return image;
    if (!image.src) throw new Error("Reattach an image that has no source.");
    // Public/built-in sources are read in the browser. The save API never
    // fetches arbitrary URLs on behalf of a user.
    const response = await fetcher(image.src);
    if (!response.ok) throw new Error(`Unable to read ${image.name} before saving.`);
    const blob = await response.blob();
    const mimeType = blob.type || image.mimeType;
    if (!isSupportedImageMimeType(mimeType) || blob.size === 0 || blob.size > maxPromptReferenceImageBytes) {
      throw new Error("Reference images must be supported images of 7 MiB or smaller.");
    }
    return { name: image.name, mimeType, size: blob.size, dataUrl: await readFileAsDataUrl(blob) };
  }));
}

export function recoverPreparedPromptReferences(original: PresetReferenceImage[], prepared: unknown): PresetReferenceImage[] {
  if (!Array.isArray(prepared) || !prepared.length) return original;
  const recovered = [...original];
  for (const entry of prepared) {
    const reference = entry?.reference as PresetReferenceImage | undefined;
    if (!Number.isInteger(entry?.index) || entry.index < 0 || entry.index >= original.length
      || !reference?.assetId || reference.src !== `/api/prompt-references/${reference.assetId}`
      || reference.dataUrl || !isSupportedImageMimeType(reference.mimeType)
      || typeof reference.name !== "string" || !Number.isFinite(reference.size)) continue;
    recovered[entry.index] = entry.pending === true
      ? { ...original[entry.index], assetId: reference.assetId }
      : reference;
  }
  return recovered;
}

export function queuePromptReferenceCleanup(fetcher: typeof fetch = fetch) {
  void fetcher("/api/prompt-references/cleanup", { method: "POST" }).catch(() => {});
}
