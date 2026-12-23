import type { ReferenceImage } from "../types";

type Entry = { owner: string; batch: string; savedAt: number; images: ReferenceImage[] };
const maxChars = 24 * 1024 * 1024;
const lifetime = 30 * 86400_000;

// Source uploads stay on this device. Never evict unsaved output recovery to make room.
export async function historyReferences(owner: string, batch: string, images?: ReferenceImage[]) {
  if (!globalThis.indexedDB) return [];
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("kavero-history-references", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("sources", { keyPath: ["owner", "batch"] }).createIndex("owner", "owner");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<ReferenceImage[]>((resolve, reject) => {
      const tx = db.transaction("sources", "readwrite");
      const store = tx.objectStore("sources");
      let result: ReferenceImage[] = [];
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      const request = store.index("owner").getAll(owner);
      request.onsuccess = () => {
        const entries = (request.result as Entry[]).sort((a, b) => b.savedAt - a.savedAt);
        const now = Date.now();
        if (images?.length && images.reduce((sum, image) => sum + image.dataUrl.length, 0) <= maxChars) {
          const next = { owner, batch, images, savedAt: now };
          store.put(next);
          const existing = entries.findIndex(item => item.batch === batch);
          if (existing !== -1) entries.splice(existing, 1);
          entries.unshift(next);
        }
        let size = 0, count = 0;
        for (const entry of entries) {
          const chars = entry.images.reduce((sum, image) => sum + image.dataUrl.length, 0);
          if (now - entry.savedAt > lifetime || count >= 10 || size + chars > maxChars) {
            store.delete([owner, entry.batch]);
            continue;
          }
          size += chars;
          count++;
          if (entry.batch === batch) result = entry.images;
        }
      };
    });
  } finally { db.close(); }
}
