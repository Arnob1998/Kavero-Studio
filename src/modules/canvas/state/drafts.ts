const DB_NAME = "kavero-canvas-drafts";
const DB_VERSION = 2;
// Keep the unowned v1 store intact. Its records cannot safely be attributed
// to whoever happens to sign in next.
const STORE_NAME = "owner-drafts";

export interface CanvasDraft {
  key: string;
  ownerId: string;
  writerId: string;
  baseUpdatedAt: string;
  baseDesignUpdatedAt: string;
  designId: string;
  pageId: string;
  canvasJson: string;
  width: number;
  height: number;
  updatedAt: number;
  cloudSyncedAt: number | null;
  dirty: boolean;
}

export interface SaveCanvasDraftInput {
  ownerId: string;
  writerId?: string;
  baseUpdatedAt: string;
  baseDesignUpdatedAt: string;
  designId: string;
  pageId: string;
  canvasJson: string;
  width: number;
  height: number;
}

function draftKey(ownerId: string, designId: string, pageId: string, writerId = "default") {
  return `${ownerId}:${designId}:${pageId}:${writerId}`;
}

function openDraftDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available."));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
        store.createIndex("designId", "designId", { unique: false });
        store.createIndex("dirty", "dirty", { unique: false });
      }
    };

    let blocked = false;
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Close other Kavero tabs to enable local recovery storage."));
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to open canvas drafts."));
  });
}

function runStore<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  return openDraftDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const request = operation(store);
        let result: T | undefined;

        if (request) {
          request.onsuccess = () => {
            result = request.result;
          };
          request.onerror = () => reject(request.error ?? new Error("Canvas draft operation failed."));
        }

        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Canvas draft transaction failed."));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error("Canvas draft transaction aborted."));
        };
      }),
  );
}

export async function saveCanvasDraft(input: SaveCanvasDraftInput) {
  const now = Date.now();
  const draft: CanvasDraft = {
    key: draftKey(input.ownerId, input.designId, input.pageId, input.writerId),
    ownerId: input.ownerId,
    writerId: input.writerId ?? "default",
    baseUpdatedAt: input.baseUpdatedAt,
    baseDesignUpdatedAt: input.baseDesignUpdatedAt,
    designId: input.designId,
    pageId: input.pageId,
    canvasJson: input.canvasJson,
    width: input.width,
    height: input.height,
    updatedAt: now,
    cloudSyncedAt: null,
    dirty: true,
  };

  await runStore("readwrite", (store) => store.put(draft));
  return draft;
}

export async function getCanvasDraft(designId: string, pageId: string, ownerId?: string, writerId = "default", previousWriterId?: string) {
  if (!ownerId) return Promise.resolve(undefined);
  const current = await runStore<CanvasDraft>("readonly", (store) => store.get(draftKey(ownerId, designId, pageId, writerId)));
  if (current || !previousWriterId) return current;
  return runStore<CanvasDraft>("readonly", (store) => store.get(draftKey(ownerId, designId, pageId, previousWriterId)));
}

export async function getRecoverableCanvasDrafts(designId: string, ownerId?: string): Promise<CanvasDraft[]> {
  if (!ownerId) return [];
  const drafts = await runStore<CanvasDraft[]>("readonly", store => store.index("designId").getAll(IDBKeyRange.only(designId)));
  return (drafts ?? []).filter(draft => draft.ownerId === ownerId && draft.designId === designId && draft.dirty);
}

export function markCanvasDraftSynced(
  designId: string, pageId: string, submittedCanvasJson: string, ownerId?: string,
  version?: { previous: string; saved: string; acknowledge?: boolean; width?: number; height?: number; writerId?: string }, cloudSyncedAt = Date.now(),
) {
  if (!ownerId) return Promise.resolve();
  return openDraftDb().then((db) => {
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(draftKey(ownerId, designId, pageId, version?.writerId));

      request.onsuccess = () => {
        const draft = request.result as CanvasDraft | undefined;
        // Compare and acknowledge in the same transaction so a delayed response
        // cannot clear a newer local edit, including one written by another tab.
        if (draft) {
          const matches = draft.canvasJson === submittedCanvasJson && version?.acknowledge !== false
            && (version?.width === undefined || draft.width === version.width)
            && (version?.height === undefined || draft.height === version.height);
          store.put({
            ...draft,
            ...(version && draft.baseUpdatedAt === version.previous ? { baseUpdatedAt: version.saved } : {}),
            ...(matches ? { dirty: false, cloudSyncedAt } : {}),
          });
        }
      };
      request.onerror = () => reject(request.error ?? new Error("Unable to read canvas draft."));

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Unable to mark canvas draft synced."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Canvas draft sync transaction aborted."));
      };
    });
  });
}

export function deleteCanvasDraftsForDesign(designId: string, ownerId?: string) {
  if (!ownerId) return Promise.resolve();
  return runStore("readwrite", (store) => {
    const index = store.index("designId");
    const request = index.openCursor(IDBKeyRange.only(designId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.value.ownerId === ownerId) cursor.delete();
      cursor.continue();
    };
    // Keep the cursor handler installed above.
  });
}

export function advanceCanvasDraftDesignVersion(designId: string, ownerId: string | undefined, previous: string, saved: string, writerId = "default") {
  if (!ownerId) return Promise.resolve();
  return runStore("readwrite", (store) => {
    const request = store.index("designId").openCursor(IDBKeyRange.only(designId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const draft = cursor.value as CanvasDraft;
      if (draft.ownerId === ownerId && draft.writerId === writerId && draft.baseDesignUpdatedAt === previous) {
        cursor.update({ ...draft, baseDesignUpdatedAt: saved });
      }
      cursor.continue();
    };
  });
}

export function archiveCanvasDraftsForDesign(designId: string, ownerId?: string, writerId = "default") {
  if (!ownerId) return Promise.resolve();
  return runStore("readwrite", (store) => {
    const request = store.index("designId").openCursor(IDBKeyRange.only(designId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const draft = cursor.value as CanvasDraft;
      if (draft.ownerId === ownerId && draft.writerId === writerId) {
        // Retain the bytes while respecting the user's choice to load the server.
        cursor.update({ ...draft, dirty: false });
      }
      cursor.continue();
    };
  });
}
