export type BrowserSubmission = { ownerId: string; clientRunId: string; createdAt: string; kind: "generation" | "edit" | "sequence" };
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("kavero-generation-submissions", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("submissions", { keyPath: ["ownerId", "clientRunId"] });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  try { return await new Promise<T>((resolve, reject) => {
    const tx = db.transaction("submissions", mode), request = action(tx.objectStore("submissions"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? new Error("Submission identity could not be retained."));
    tx.onerror = () => reject(tx.error);
  }); } finally { db.close(); }
}
export const retainSubmission = (row: BrowserSubmission) => transaction("readwrite", store => store.put(row));
export const forgetSubmission = (owner: string, key: string) => transaction("readwrite", store => store.delete([owner, key]));
export async function loadSubmissions(owner: string): Promise<BrowserSubmission[]> {
  const rows = await transaction("readonly", store => store.getAll(IDBKeyRange.bound([owner, ""], [owner, "\uffff"])));
  return rows.filter(row => row.ownerId === owner && typeof row.clientRunId === "string" && row.clientRunId.length > 0 && row.clientRunId.length <= 200
    && typeof row.createdAt === "string" && ["generation", "edit", "sequence"].includes(row.kind)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
