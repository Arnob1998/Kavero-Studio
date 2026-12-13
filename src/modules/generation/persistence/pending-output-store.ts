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
  if (run.saveRecovery?.ownerId !== ownerId) throw new Error("Recovery account mismatch.");
  const batchId = run.saveRecovery.batchId;
  if (run.saveRecovery.outputs.every(output => output.state === "saved" || output.state === "deleted")) {
    await transaction("readwrite", store => store.delete([ownerId, batchId])); return;
  }
  await transaction("readwrite", store => store.put({ ownerId, batchId, run }));
}
export async function loadPendingOutputs(ownerId: string): Promise<GenerationRun[]> {
  const rows = await transaction("readonly", store => store.getAll(IDBKeyRange.bound([ownerId, ""], [ownerId, "\uffff"])));
  return rows.filter(row => row.ownerId === ownerId && row.run?.saveRecovery?.ownerId === ownerId
    && row.run.saveRecovery.batchId === row.batchId && Array.isArray(row.run.images)
    && typeof row.run.prompt === "string" && typeof row.run.createdAt === "string" && typeof row.run.settings?.model === "string"
    && Array.isArray(row.run.warnings) && Array.isArray(row.run.saveRecovery.outputs)
    && row.run.images.every((image: { id?: unknown; dataUrl?: unknown }) => typeof image.id === "string" && typeof image.dataUrl === "string" && image.dataUrl.startsWith("data:image/"))
    && row.run.saveRecovery.outputs.every((output: { imageId?: unknown; outputId?: unknown; state?: unknown }) => typeof output.imageId === "string" && typeof output.outputId === "string" && ["pending","saving","failed","saved","deleted"].includes(String(output.state))))
    .map(row => row.run as GenerationRun).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
