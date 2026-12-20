import { StorageError, type StoredObjectRef } from "./storage-provider";

/** Check both the stored key and the path used by the backend before any I/O. */
export function assertStorageOwner(owner: string, ref: StoredObjectRef) {
  if (ref.providerId === "google-drive") return;

  function owned(key: string) {
    if (typeof key !== "string" || /[\\%\x00-\x1f]/.test(key)) return false;
    const parts = key.split("/");
    if (parts.some(part => !part || part === "." || part === "..")) return false;
    // Older objects use <owner>/... instead of users/<owner>/...
    return parts[0] === "users"
      ? parts.length >= 3 && parts[1] === owner
      : parts.length >= 2 && parts[0] === owner;
  }

  if (!owner || !owned(ref.objectKey) || (ref.path != null && !owned(ref.path))) {
    throw new StorageError("The managed object does not belong to this account.", {
      code: "permission_denied",
      providerId: ref.providerId,
    });
  }
}
