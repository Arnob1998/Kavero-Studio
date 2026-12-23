import type { GeneratedImage, GenerationRun } from "../types";
import { getBrowserImageModelByAlias } from "@/modules/model-providers/image-browser";

export interface HistoryRow {
  id: string;
  prompt: string;
  model_id: string;
  model_label: string;
  created_at: string;
  settings: Record<string, unknown>;
  generated_text: string | null;
  reference_images: Array<{ name?: string }>;
  generated_images: Array<{ id: string; variant: number; mime_type: string; output_id?: string | null }>;
}

export function galleryUrl(id: string) {
  return "/api/gallery/images/" + encodeURIComponent(id) + "/content";
}

export function savedImageId(run: GenerationRun, image: GeneratedImage) {
  const output = run.saveRecovery?.outputs.find(item => item.outputId === image.id);
  return output ? (output.state === "saved" ? output.imageId : undefined) : image.savedImageId;
}

// Never expose provider destinations, storage keys, or arbitrary settings to the browser.
export function historyRun(row: HistoryRow, ownerId: string): GenerationRun {
  const s = row.settings;
  const value = (key: string, fallback = "") => typeof s[key] === "string" ? s[key] : fallback;
  const images = [...row.generated_images].sort((a, b) => a.variant - b.variant).map(image => ({
    id: image.output_id || image.id, variant: image.variant, mimeType: image.mime_type,
    galleryId: image.id, savedImageId: image.id,
    dataUrl: galleryUrl(image.id) + "?preview=320",
  }));
  return {
    id: value("clientRunId") || row.id, historyId: row.id, ownerId, previewOnly: true,
    kind: "image", createdAt: row.created_at, model: row.model_id, modelLabel: row.model_label,
    prompt: row.prompt, text: row.generated_text ?? "", images, warnings: [], referenceImages: [],
    referenceNames: row.reference_images.map(ref => typeof ref?.name === "string" ? ref.name : "Reference image"),
    parentRunId: value("sourceGenerationId") || undefined, sourceImageId: value("sourceImageId") || undefined,
    sequenceFrame: !!s.sequenceContext,
    settings: {
      model: getBrowserImageModelByAlias(row.model_id)?.legacyModelId ?? row.model_id,
      count: String(typeof s.count === "number" ? s.count : images.length),
      aspect: value("aspectRatio", s.localJobId ? "1:1" : "auto"), quality: value("imageSize", s.localJobId ? "512" : "1K"),
      thinking: value("thinking", "balanced"), providerQuality: value("quality", "auto"),
      background: value("background", "auto"),
    },
  };
}

export function mergeHistory(live: GenerationRun[], saved: GenerationRun[]) {
  const rows = new Map<string, GenerationRun>();
  const aliases = new Map<string, string>();
  for (const run of [...live, ...saved]) {
    const stable = run.historyId ?? run.saveRecovery?.batchId ?? run.id;
    const existing = rows.get(stable);
    if (!existing) rows.set(stable, run);
    aliases.set(run.id, (existing ?? run).id);
    aliases.set(stable, (existing ?? run).id);
  }
  const byId = new Map([...rows.values()].map(run => [run.id, run]));
  return [...rows.values()].map(run => {
    let root = run;
    const visited = new Set<string>();
    while (root.parentRunId && !visited.has(root.id)) {
      visited.add(root.id);
      const parent = byId.get(aliases.get(root.parentRunId) ?? root.parentRunId);
      if (!parent) break;
      root = parent;
    }
    return { ...run, iterationRootId: root.iterationRootId ?? root.id };
  }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
