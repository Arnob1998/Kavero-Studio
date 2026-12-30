import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepPendingOutput, loadPendingOutputs } from "./pending-output-store";
import type { SubmissionStatus } from "../services/submission-status";
import type { GenerationRun } from "../types";

// Small transaction fixture exercises the native-store boundary without adding an IDB dependency.
// Real IndexedDB/browser persistence remains part of consolidated live acceptance.
const rows = new Map<string, unknown>();
const key = (parts: unknown) => JSON.stringify(parts);
const run = (changes = {}): GenerationRun => ({ ownerId: "owner-a", submissionId: "original-submission", id: "run",
  prompt: "Draw a tree", model: "model", modelLabel: "Model", kind: "image", images: [{ id: "image", variant: 1,
    mimeType: "image/png", dataUrl: "data:image/png;base64,AQID" }], text: "", referenceImages: [], createdAt: "2026-12-14",
  settings: { model: "model", count: "1", thinking: "auto", aspect: "auto", quality: "auto", providerQuality: "auto", background: "auto" },
  warnings: [], ...changes });

beforeEach(() => {
  rows.clear();
  vi.stubGlobal("IDBKeyRange", { bound: (lower: string[], upper: string[]) => ({ lower, upper }) });
  vi.stubGlobal("indexedDB", { open: () => {
    const opening: Record<string, unknown> = {};
    opening.result = { close() {}, transaction() {
      const tx: Record<string, unknown> = {};
      const result = (value: unknown) => {
        queueMicrotask(() => (tx.oncomplete as () => void)?.());
        return { result: value };
      };
      tx.objectStore = () => ({
        get(parts: string[]) {
          const read = { result: structuredClone(rows.get(key(parts))), onsuccess: undefined as undefined | (() => void) };
          queueMicrotask(() => read.onsuccess?.());
          return read;
        },
        put(value: { ownerId: string; batchId: string }) { rows.set(key([value.ownerId, value.batchId]), structuredClone(value)); return result(undefined); },
        delete(parts: string[]) { rows.delete(key(parts)); return result(undefined); },
        getAll(range: { lower: string[] }) { return result([...rows.values()].filter(value => (value as { ownerId: string }).ownerId === range.lower[0])); },
      });
      return tx;
    } };
    queueMicrotask(() => (opening.onsuccess as () => void)?.());
    return opening;
  } });
});
afterEach(() => vi.unstubAllGlobals());

it("retains original owned bytes without fabricating a save receipt", async () => {
  const received = run();
  await keepPendingOutput("owner-a", received);
  expect(await loadPendingOutputs("owner-a")).toEqual([received]);
  expect(await loadPendingOutputs("owner-b")).toEqual([]);
  expect((await loadPendingOutputs("owner-a"))[0]!.saveRecovery).toBeUndefined();
});

it("refuses cross-owner retention or output without a durable identity", async () => {
  await expect(keepPendingOutput("owner-b", run())).rejects.toThrow("account mismatch");
  await expect(keepPendingOutput("owner-a", run({ submissionId: undefined }))).rejects.toThrow("identity");
  expect(rows.size).toBe(0);
});

it("removes retained bytes once original save receipts are terminal", async () => {
  await keepPendingOutput("owner-a", run());
  await keepPendingOutput("owner-a", run({ saveRecovery: { ownerId: "owner-a", batchId: "original-submission",
    outputs: [{ imageId: "image", outputId: "image", state: "saved" }] } }));
  expect(await loadPendingOutputs("owner-a")).toEqual([]);
});

it("rejects tampered owner/identity rows while keeping legitimate unsaved receipts", async () => {
  const recovery = run({ saveRecovery: { ownerId: "owner-a", batchId: "original-submission", outputs: [{ imageId: "image", outputId: "image", state: "failed" }] } });
  await keepPendingOutput("owner-a", recovery);
  rows.set("tampered-owner", { ownerId: "owner-a", batchId: "foreign", run: run({ ownerId: "owner-b", submissionId: "foreign" }) });
  rows.set("tampered-id", { ownerId: "owner-a", batchId: "different", run: run() });
  expect(await loadPendingOutputs("owner-a")).toEqual([recovery]);
});

it("keeps both originals when only the first receipt arrived", async () => {
  const partial = run({ images: [...run().images, { ...run().images[0], id: "second", variant: 2 }],
    settings: { ...run().settings, count: "2" }, saveRecovery: { ownerId: "owner-a", batchId: "original-submission",
      outputs: [{ imageId: "first", outputId: "image", state: "saved" }] } });
  await keepPendingOutput("owner-a", partial);
  expect(await loadPendingOutputs("owner-a")).toEqual([partial]);
});

it("releases the original only after its receipt and the other requested cancellation are confirmed", async () => {
  const draft = run({ settings: { ...run().settings, count: "2" } });
  await keepPendingOutput("owner-a", draft);
  const { reconcileRun } = await import("./recovery");
  const status: SubmissionStatus = { ownerId: "owner-a", clientRunId: "run", submissionId: "original-submission", expectedCount: 2,
    variants: [{ variant: 1, state: "received", outputIds: ["image"] }, { variant: 2, state: "cancelled" }],
    outputs: [{ imageId: "first", outputId: "image", variant: 1, mimeType: "image/png", state: "saved" }], run: null };
  const next = reconcileRun(draft, status);
  await keepPendingOutput("owner-a", next);
  expect(await loadPendingOutputs("owner-a")).toEqual([]);
});

it("preserves a missing original when a later review only reads a saved subset", async () => {
  const second = { ...run().images[0]!, id: "second", dataUrl: "data:image/png;base64,BAUG" };
  await keepPendingOutput("owner-a", run({ images: [...run().images, second] }));
  await keepPendingOutput("owner-a", run({ saveRecovery: { ownerId: "owner-a", batchId: "original-submission",
    outputs: [{ imageId: "first", outputId: "image", state: "saved" }] } }));
  const drafts = await loadPendingOutputs("owner-a");
  expect(drafts[0]?.images).toEqual([...run().images, second]);
});

it("does not let a conflicting submission ID replace another draft with the same batch key", async () => {
  const original = run();
  await keepPendingOutput("owner-a", original);
  const conflict = run({ submissionId: "different", saveRecovery: {
    ownerId: "owner-a", batchId: "original-submission", outputs: [] } });
  await expect(keepPendingOutput("owner-a", conflict)).rejects.toThrow("identity");
  expect(await loadPendingOutputs("owner-a")).toEqual([original]);
  rows.set(key(["owner-a", "original-submission"]), { ownerId: "owner-a", batchId: "original-submission", run: conflict });
  expect(await loadPendingOutputs("owner-a")).toEqual([]);
});
