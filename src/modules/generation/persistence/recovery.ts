import type { SubmissionStatus } from "../services/submission-status";
import type { GenerationRun } from "../types";
import type { GenerationSaveRecovery, SaveSummary } from "./save-contract";

type RunIdentity = Pick<GenerationRun, "ownerId" | "saveRecovery" | "submissionId">;

export function runOwner(run: RunIdentity) {
  if (run.saveRecovery && (!run.saveRecovery.ownerId ||
      (run.ownerId !== undefined && run.ownerId !== run.saveRecovery.ownerId))) return null;
  return run.ownerId ?? run.saveRecovery?.ownerId;
}

export function visibleTo(run: RunIdentity, owner: string | null) {
  const account = runOwner(run);
  return account === undefined ? run.submissionId === undefined : !!owner && account === owner;
}

export function draftKey(run: (RunIdentity & { images?: Image[] }) | null | undefined, owner: string | null): string | null {
  if (!run || !owner || runOwner(run) !== owner || !Array.isArray(run.images) || !run.images.length) return null;
  const key = run.saveRecovery ? run.saveRecovery.batchId : run.submissionId;
  if (typeof key !== "string" || !key.trim() || (run.submissionId !== undefined && run.submissionId !== key)) return null;
  return key;
}

type Image = { id: string; variant: number };

export function uniqueReceipt(outputs: SaveSummary[], id: string) {
  const matches = outputs.filter(row => row?.outputId === id);
  const row = matches[0];
  return matches.length === 1 && row.imageId && outputs.filter(item => item?.imageId === row.imageId).length === 1
    ? row : undefined;
}

function receiptCoverage(images: Image[], recovery: GenerationSaveRecovery | undefined, owner: string | null, count: number) {
  if (!owner || recovery?.ownerId !== owner || !recovery.batchId || !Array.isArray(recovery.outputs) ||
      !images.length || images.length !== recovery.outputs.length || !Number.isInteger(count) || count < 1 ||
      new Set(images.map(image => image.id)).size !== images.length) return false;
  const variants = new Set(images.map(image => image.variant));
  for (const index of recovery.resolvedWithoutImage ?? []) {
    if (!Number.isInteger(index) || index < 1 || index > count || variants.has(index)) return false;
    variants.add(index);
  }
  return variants.size === count && images.every(image => image.id && Number.isInteger(image.variant) &&
    image.variant >= 1 && image.variant <= count && uniqueReceipt(recovery.outputs, image.id));
}

export function settled(outputs: SaveSummary[]) {
  return outputs.length > 0 && outputs.every(row => row?.state === "saved" || row?.state === "deleted");
}

export function confirmedRun(run: GenerationRun, owner: string) {
  return confirmedOutputs(run, owner, Number(run.settings.count));
}

export function confirmedOutputs(run: RunIdentity & { images?: Image[] }, owner: string, count: number) {
  const recovery = run.saveRecovery;
  return !!recovery && draftKey(run, owner) !== null &&
    receiptCoverage(run.images ?? [], recovery, owner, count) && settled(recovery.outputs);
}

export function saveActions(run: GenerationRun, recovery: GenerationSaveRecovery) {
  const outputs = Array.isArray(recovery.outputs) ? recovery.outputs : [];
  const matched = run.images.map(image => uniqueReceipt(outputs, image.id));
  const ambiguous = !draftKey(run, recovery.ownerId) || matched.some(row => !row) ||
    new Set(run.images.map(image => image.id)).size !== run.images.length;
  const retry = ambiguous ? [] : outputs.filter(row => row?.state === "failed" && matched.includes(row));
  const accounted = new Set([...run.images.map(image => image.variant), ...recovery.resolvedWithoutImage ?? []]);
  const unconfirmed = ambiguous || accounted.size < Number(run.settings.count) ||
    outputs.some(row => !retry.includes(row) && !settled([row]));
  return { retry, unconfirmed, saved: outputs.filter(row => row?.state === "saved").length };
}

export function reconcileRun(run: GenerationRun, status: SubmissionStatus): GenerationRun {
  const recovery = run.saveRecovery;
  if (draftKey(run, status.ownerId) !== status.submissionId) return run;
  const expected = status.variants.flatMap(v => v.outputIds ?? []);
  if (expected.some(id => !run.images.some(image => image.id === id)) ||
      new Set(expected).size !== expected.length || status.outputs.length !== expected.length ||
      (status.expectedCount && status.expectedCount !== Number(run.settings.count))) return run;
  const outputs: SaveSummary[] = [];
  for (const image of run.images) {
    const found = uniqueReceipt(status.outputs, image.id);
    const previous = recovery && uniqueReceipt(recovery.outputs, image.id);
    if (!found || (previous && previous.imageId !== found.imageId) ||
        !status.outputs.some(row => row === found && row.variant === image.variant) ||
        !status.variants.some(v => v.variant === image.variant && v.state === "received" && v.outputIds?.includes(image.id))) return run;
    outputs.push(previous && settled([previous]) && found.state !== "deleted" ? previous :
      { outputId: image.id, imageId: found.imageId, state: found.state });
  }
  const resolvedWithoutImage = status.variants.filter(v => v.state === "cancelled" ||
    (v.state === "received" && v.outputIds?.length === 0)).map(v => v.variant);
  return { ...run, saveRecovery: { batchId: status.submissionId, ownerId: status.ownerId, outputs, resolvedWithoutImage } };
}

export function summarize(status: SubmissionStatus) {
  const counts = { saved: 0, cancelled: 0, unconfirmed: 0, failed: 0, deleted: 0, empty: 0 };
  const expected = status.expectedCount ?? status.variants.length;
  if (!expected) counts.unconfirmed++;
  for (let i = 1; i <= expected; i++) {
    const rows = status.variants.filter(row => row.variant === i);
    const variant = rows[0];
    if (rows.length !== 1) { counts.unconfirmed++; continue; }
    if (variant.state === "cancelled") { counts.cancelled++; continue; }
    if (variant.state !== "received") { counts.unconfirmed++; continue; }
    if (!variant.outputIds) {
      // Older status responses don't enumerate expected outputs.
      const available = status.outputs.filter(row => row.variant === i || (!row.variant && expected === 1));
      if (!available.length) counts.unconfirmed++;
      for (const row of available) count(row);
      continue;
    }
    if (!variant.outputIds.length) counts.empty++;
    for (const id of variant.outputIds) {
      const row = uniqueReceipt(status.outputs, id);
      if (variant.outputIds.filter(value => value === id).length !== 1 ||
          !status.outputs.some(output => output === row && output.variant === i)) counts.unconfirmed++;
      else count(row!);
    }
  }
  function count(row: SaveSummary) {
    if (row.state === "saved" || row.state === "deleted" || row.state === "failed") counts[row.state]++;
    else counts.unconfirmed++;
  }
  return counts;
}

export function revision(status?: SubmissionStatus) {
  if (!status) return "unchecked";
  if (status.revision) return status.revision;
  return JSON.stringify([status.expectedCount,
    status.variants.map(v => [v.variant, v.state, v.outputIds?.slice().sort()]).sort(),
    status.outputs.map(o => [o.variant, o.outputId, o.imageId, o.state]).sort()]);
}
