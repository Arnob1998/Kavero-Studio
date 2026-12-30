import { afterEach, expect, it, vi } from "vitest";
import { historyRun, mergeHistory, savedImageId, type HistoryRow } from "./history";
import { openHistoryRun } from "../components/use-generation-history";

const row: HistoryRow = {
  id: "batch", model_id: "retired-model", model_label: "Legacy", prompt: "Tree",
  created_at: "2026-12-22T00:00:00Z", generated_text: null, settings: { clientRunId: "run", storageKey: "private" },
  reference_images: [], generated_images: [
    { id: "second", mime_type: "image/png", variant: 2 },
    { id: "first", mime_type: "image/png", variant: 1, output_id: "original" },
  ],
};
const run = historyRun(row, "owner");
afterEach(() => vi.unstubAllGlobals());

it("projects only display metadata, orders variants, and prefers live results", () => {
  expect(JSON.stringify(run)).not.toContain("private");
  expect(run.images.map(image => image.id)).toEqual(["original", "second"]);
  const live = { ...run, previewOnly: false, id: "batch" };
  const child = { ...run, id: "child", historyId: "other", parentRunId: "run" };
  const merged = mergeHistory([live], [run, child]);
  expect(merged).toHaveLength(2);
  expect(merged[0].previewOnly).toBe(false);
  expect(merged[1].iterationRootId).toBe("batch");
  expect(mergeHistory([], [child])[0].iterationRootId).toBe("child");
  expect(mergeHistory([], [child, { ...run, parentRunId: "child" }])).toHaveLength(2);
});

it("never reuses a deleted or failed output as a saved asset", () => {
  for (const state of ["failed", "deleted", "saved"] as const) {
    const saveRecovery = { batchId: "batch", ownerId: "owner", outputs: [{ outputId: "original", imageId: "first", state }] };
    expect(savedImageId({ ...run, saveRecovery }, run.images[0])).toBe(state === "saved" ? "first" : undefined);
  }
});

it("refuses cross-account and cancelled opens before fetching any image", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const controller = new AbortController();
  await expect(openHistoryRun(run, [], "other", controller.signal)).rejects.toThrow("Account changed");
  controller.abort();
  await expect(openHistoryRun(run, [], "owner", controller.signal)).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});

it("keeps available images and loads a source beyond the first page", async () => {
  const image = () => ({ ok: true, blob: async () => new Blob(["png"], { type: "image/png" }) });
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(image())
    .mockResolvedValueOnce({ ok: true, json: async () => ({ owner: "owner", runs: [run] }) })
    .mockResolvedValueOnce(image());
  vi.stubGlobal("fetch", fetcher);
  const child = { ...run, id: "child", historyId: "child-batch", parentRunId: "run", sourceImageId: "original" };
  const result = await openHistoryRun(child, [], "owner", new AbortController().signal);
  expect(result.images.map(image => image.id)).toEqual(["second"]);
  expect(result.warnings).toHaveLength(1);
  expect(result.referenceImages[0].dataUrl).toMatch(/^data:image\/png/);
  expect(fetcher.mock.calls[2][0]).toBe("/api/generation-history?parent=run");
});
