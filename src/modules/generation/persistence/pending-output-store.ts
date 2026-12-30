import { confirmedRun, draftKey, runOwner } from "./recovery";
import type { GenerationRun } from "../types";
const dbName = "kavero-generated-save-recovery";
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("outputs", { keyPath: ["ownerId", "batchId"] });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transaction<T>(mode: IDBTransactionMode, request: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("outputs", mode);
      const operation = request(tx.objectStore("outputs"));
      tx.oncomplete = () => resolve(operation.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("Output recovery write was interrupted."));
    });
  } finally { db.close(); }
}
export async function keepPendingOutput(ownerId: string, run: GenerationRun) {
  if (runOwner(run) !== ownerId) throw new Error("Recovery account mismatch.");
  const batchId = draftKey(run, ownerId);
  if (!batchId) throw new Error("Received output identity is unavailable.");
  await transaction("readwrite", store => {
    const key = [ownerId, batchId];
    const read = store.get(key);
    read.onsuccess = () => {
      const prior: GenerationRun | undefined = read.result?.run;
      const retained = prior && draftKey(prior, ownerId) === batchId
        ? prior.images.filter(image => !run.images.some(incoming => incoming.id === image.id)) : [];
      if (!retained.length && confirmedRun(run, ownerId)) store.delete(key);
      else store.put({ ownerId, batchId, run: retained.length ? { ...run, images: [...run.images, ...retained] } : run });
    };
    return read;
  });
}
export async function loadPendingOutputs(ownerId: string): Promise<GenerationRun[]> {
  const rows = await transaction("readonly", store => store.getAll(IDBKeyRange.bound([ownerId, ""], [ownerId, "\uffff"])));
  return rows.filter(row => row?.ownerId === ownerId && typeof row.batchId === "string"
    && draftKey(row.run, ownerId) === row.batchId
    && typeof row.run.prompt === "string" && typeof row.run.createdAt === "string" && typeof row.run.settings?.model === "string"
    && Array.isArray(row.run.warnings)
    && row.run.images.every((image: { id?: unknown; dataUrl?: unknown }) => image && typeof image.id === "string" && typeof image.dataUrl === "string" && image.dataUrl.startsWith("data:image/"))
    && (!row.run.saveRecovery || (Array.isArray(row.run.saveRecovery.outputs) && row.run.saveRecovery.outputs.every((output: { imageId?: unknown; outputId?: unknown; state?: unknown }) => output && typeof output.imageId === "string" && typeof output.outputId === "string" && ["pending","saving","failed","saved","deleted"].includes(String(output.state))))))
    .map(row => row.run as GenerationRun).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
