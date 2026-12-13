import { getGoogleDriveAccountId, reserveGoogleDriveFileId } from "@/lib/google-drive-account";
import { fetchGoogleDrive } from "@/lib/google-drive-errors";
import { getGoogleDriveAccessTokenForUser, getGoogleDriveConnection, uploadGoogleDriveFile, deleteGoogleDriveFile } from "@/lib/google-drive";
import { StorageError, type StoredObjectRef } from "@/modules/storage/storage-provider";

export async function prepareDrivePromptReference(ownerId: string, name: string, mimeType: string) {
  const connection = await getGoogleDriveConnection(ownerId);
  if (!connection || connection.folder_status === "missing") throw new Error("Connect an available Google Drive folder before saving reference images.");
  const token = await getGoogleDriveAccessTokenForUser(ownerId);
  if (!token) throw new Error("Reconnect Google Drive before saving reference images.");
  const driveAccountId = await getGoogleDriveAccountId(token);
  const fileId = await reserveGoogleDriveFileId(token);
  const ref: StoredObjectRef = {
    providerId: "google-drive", kind: "connected", purpose: "prompt-reference",
    objectKey: fileId, externalId: fileId, status: "available", version: 1,
    metadata: { folderId: connection.folder_id, name, contentType: mimeType, driveAccountId },
  };
  return {
    context: { providerId: "google-drive", folderId: connection.folder_id, name, ref },
    async upload(bytes: Uint8Array): Promise<StoredObjectRef> {
      const file = await uploadGoogleDriveFile(token, { id: fileId, folderId: connection.folder_id, name, mimeType, data: Buffer.from(bytes) });
      if (file.id !== fileId) throw new Error("The reference upload returned an unexpected file receipt.");
      return ref;
    },
  };
}

export async function readDrivePromptReference(ownerId: string, ref: StoredObjectRef) {
  const token = await boundToken(ownerId, ref);
  return fetchGoogleDrive(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(ref.externalId ?? ref.objectKey)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000),
  });
}

export async function deleteDrivePromptReference(ownerId: string, ref: StoredObjectRef) {
  const token = await boundToken(ownerId, ref);
  await deleteGoogleDriveFile(token, ref.externalId ?? ref.objectKey);
}

async function boundToken(ownerId: string, ref: StoredObjectRef) {
  const token = await getGoogleDriveAccessTokenForUser(ownerId);
  if (!token) throw new Error("Reconnect Google Drive to access this reference.");
  const expected = ref.metadata?.driveAccountId;
  // Legacy readable receipts lack an account binding. Never infer one from the
  // currently connected account; new/recoverable receipts always carry it.
  if (expected !== undefined && (typeof expected !== "string" || await getGoogleDriveAccountId(token) !== expected)) {
    throw new StorageError("Connect the Google account that originally saved this reference. The file has not been reassigned.", {
      code: "permission_denied", providerId: "google-drive",
    });
  }
  return token;
}

export async function verifyDrivePromptReference(ownerId: string, ref: StoredObjectRef, digest: string, size: number, mimeType: string) {
  if (typeof ref.metadata?.driveAccountId !== "string") return false;
  const token = await boundToken(ownerId, ref);
  const response = await fetchGoogleDrive(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(ref.objectKey)}?fields=id,mimeType,size,parents,trashed,sha256Checksum`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) { await response.body?.cancel(); return false; }
  const file = await response.json();
  return file.id === ref.objectKey && file.trashed === false && file.mimeType === mimeType
    && file.size === String(size) && file.sha256Checksum === digest
    && Array.isArray(file.parents) && file.parents.length === 1 && file.parents[0] === ref.metadata?.folderId;
}
