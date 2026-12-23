import { managedSaveLocation } from "@/modules/storage/managed/restore-location";
import { ownerStorageProvider } from "@/modules/storage/preference";
import { createAdminClient } from "@/lib/supabase/admin";
import { workspaceStorageProvider } from "@/lib/deployment-profile";
import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { getGoogleDriveAccessTokenForUser, getGoogleDriveConnection, uploadGoogleDriveFile } from "@/lib/google-drive";
import { getGoogleDriveAccountId, reserveGoogleDriveFileId } from "@/lib/google-drive-account";
import { fetchGoogleDrive, googleDriveResponseError } from "@/lib/google-drive-errors";
import { resolveRuntimeManagedStorageBackend } from "@/modules/storage/managed/runtime";
import type { ManagedStorageBackend } from "@/modules/storage/managed/kavero-managed-storage";
import { StorageError, type StoredObjectRef } from "@/modules/storage/storage-provider";
import type { SaveBatch, SaveDestination, SaveMapping, SaveOutput } from "./save-contract";

// Only persist the destination identity. Tokens and backend clients stay in this request.
export async function snapshotSaveDestination(owner: string): Promise<SaveDestination | null> {
  try {
    const admin = createAdminClient();
    const provider = await ownerStorageProvider(owner, admin);
    const storage = await resolveSaveStorage(owner, admin, undefined,
      { env: { ...process.env, KAVERO_STORAGE_PROVIDER: provider } });
    return storage.destination;
  } catch {
    // The user may have explicitly chosen Generate anyway.
    return null;
  }
}

export const bytesSHA = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
export type SaveStorage = { destination: SaveDestination; backend?: ManagedStorageBackend; token?: string };
export async function resolveSaveStorage(owner: string, admin: unknown, pinned?: SaveDestination,
  options: { env?: Record<string, string | undefined>; managedBackend?: ManagedStorageBackend } = {}): Promise<SaveStorage> {
  const env = options.env ?? process.env;
  const provider = pinned?.providerId ?? workspaceStorageProvider(env);
  if (provider === "google-drive") {
    const connection = await getGoogleDriveConnection(owner);
    const token = await getGoogleDriveAccessTokenForUser(owner);
    if (!connection || !token) throw new Error("Connect Google Drive before saving these images.");
    const driveAccountId = await getGoogleDriveAccountId(token);
    if (pinned?.providerId === "google-drive" && pinned.driveAccountId !== driveAccountId) throw new Error("Restore the original Google account to retry this save.");
    return { token, destination: pinned ?? { providerId: "google-drive", driveAccountId, folderId: connection.folder_id } };
  }
  if (provider !== "kavero-managed") throw new Error("The save destination is not supported.");
  const resolved = resolveRuntimeManagedStorageBackend({ admin, env: { ...env,
    ...(pinned?.providerId === "kavero-managed" ? { KAVERO_MANAGED_STORAGE_BACKEND: pinned.backendId } : {}) }, managedBackend: options.managedBackend });
  if (!resolved.ok || !["local-filesystem", "supabase-storage"].includes(resolved.backend.id)) throw new Error("Managed storage is unavailable. Restore its original configuration to retry.");
  const backend = resolved.backend;
  await backend.ensureReady({ userId: owner, purpose: "generated-image" });
  await backend.ensureReady({ userId: owner, purpose: "generated-metadata" });
  let location: string;
  if (backend.id === "local-filesystem") {
    const root = await realpath(/* turbopackIgnore: true */ env.KAVERO_LOCAL_STORAGE_ROOT || "");
    const info = await stat(/* turbopackIgnore: true */ root);
    if (!env.KAVERO_LOCAL_STORAGE_ROOT || !info.isDirectory()) throw new Error("The original storage directory is unavailable.");
    location = managedSaveLocation(bytesSHA(`${root}|${info.dev}|${info.ino}`), env.KAVERO_VERIFIED_STORAGE_RESTORE);
  } else {
    const url = env.SUPABASE_INTERNAL_URL || env.NEXT_PUBLIC_SUPABASE_URL;
    if (!url) throw new Error("Managed storage is not configured.");
    location = bytesSHA(url.replace(/\/$/, ""));
  }
  const destination: SaveDestination = { providerId: "kavero-managed", backendId: backend.id as "local-filesystem" | "supabase-storage", location };
  if (pinned?.providerId === "kavero-managed" && (pinned.backendId !== destination.backendId || pinned.location !== location)) throw new Error("Restore the original storage location to retry this save.");
  return { destination, backend };
}

export async function createSaveMapping(batch: SaveBatch, output: SaveOutput, storage: SaveStorage): Promise<SaveMapping> {
  const extension = output.mime_type === "image/jpeg" ? "jpg" : output.mime_type.split("/")[1];
  const ref = async (metadata: boolean): Promise<StoredObjectRef> => {
    const name = metadata ? "metadata.json" : `image.${extension}`;
    const purpose = metadata ? "generated-metadata" : "generated-image";
    if (storage.token && storage.destination.providerId === "google-drive") {
      const id = await reserveGoogleDriveFileId(storage.token);
      return { providerId: "google-drive", kind: "connected", purpose, objectKey: id, externalId: id,
        externalUrl: `https://drive.google.com/file/d/${id}/view`, status: "available", version: 1,
        metadata: { name: `${String(batch.run_metadata.prompt).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "image"}-${output.id.slice(0, 8)}${metadata ? "-metadata" : ""}.${metadata ? "json" : extension}`, driveAccountId: storage.destination.driveAccountId, folderId: storage.destination.folderId, generationSaveId: output.id } };
    }
    const key = `users/${output.owner_id}/generation-saves/${output.batch_id}/${output.id}/${name}`;
    return { providerId: "kavero-managed", kind: "managed", purpose, objectKey: key, path: key,
      bucket: metadata ? "kavero-generated-metadata" : "kavero-generated-images", status: "available", version: 1,
      metadata: { name, backendProviderId: storage.backend!.id, generationSaveId: output.id } };
  };
  const imageRef = await ref(false), metadataRef = await ref(true);
  return { imageRef, metadataRef, metadataBody: JSON.stringify({ ...batch.run_metadata,
    model: batch.run_metadata.model_id, modelLabel: batch.run_metadata.model_label,
    generatedText: batch.run_metadata.generated_text, referenceImages: batch.run_metadata.reference_images,
    generationId: batch.id, imageId: output.id, outputId: output.output_id, variant: output.variant,
    mimeType: output.mime_type, sizeBytes: output.size_bytes, sha256: output.sha256 }) };
}

export async function readSaveObject(storage: SaveStorage, owner: string, ref: StoredObjectRef, sha: string, size: number, mimeType: string) {
  if (storage.token) {
    const response = await fetchGoogleDrive(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(ref.objectKey)}?fields=id,size,mimeType,sha256Checksum,parents,trashed`, { headers: { Authorization: `Bearer ${storage.token}` } });
    if (response.status === 404) { await response.body?.cancel(); return false; }
    if (!response.ok) throw await googleDriveResponseError(response, "Drive could not confirm this saved file.");
    const value = await response.json();
    if (value.id !== ref.objectKey || value.size !== String(size) || value.mimeType !== mimeType || value.sha256Checksum !== sha || value.trashed !== false
      || value.parents?.length !== 1 || value.parents[0] !== ref.metadata?.folderId) throw new Error("The stored file differs from this result. It was not overwritten.");
    return true;
  }
  try {
    const result = await storage.backend!.readObject({ userId: owner, ref });
    const reader = new Response(result.data as BodyInit).body!.getReader();
    const hash = createHash("sha256"); let count = 0;
    try {
      while (true) { const chunk = await reader.read(); if (chunk.done) break; count += chunk.value.byteLength;
        if (count > size) throw new Error("The stored file differs from this result."); hash.update(chunk.value); }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    if (count !== size || hash.digest("hex") !== sha) throw new Error("The stored file differs from this result. It was not overwritten.");
    return true;
  } catch (error) { if (error instanceof StorageError && error.code === "missing") return false; throw error; }
}

export async function ensureSaveObject(storage: SaveStorage, owner: string, ref: StoredObjectRef, bytes: Buffer, mimeType: string, active: () => void) {
  const sha = bytesSHA(bytes);
  active(); if (await readSaveObject(storage, owner, ref, sha, bytes.length, mimeType)) { active(); return; }
  active(); let failure: unknown;
  try {
    if (storage.token) {
      const receipt = await uploadGoogleDriveFile(storage.token, { id: ref.objectKey, folderId: String(ref.metadata?.folderId), name: String(ref.metadata?.name), mimeType, data: bytes });
      if (receipt.id !== ref.objectKey) throw new Error("The upload returned an unexpected receipt.");
    } else {
      const receipt = await storage.backend!.uploadObject({ userId: owner, purpose: ref.purpose, name: String(ref.metadata?.name), mimeType, data: bytes, metadata: { ...ref.metadata, objectKey: ref.objectKey } });
      if (receipt.ref.objectKey !== ref.objectKey || receipt.ref.path !== ref.path || receipt.ref.bucket !== ref.bucket) throw new Error("The upload returned an unexpected receipt.");
    }
    // A confirmed immutable create needs no image download. Only an uncertain
    // acknowledgement or existing object needs the digest reconciliation read.
    active(); return;
  } catch (error) { failure = error; }
  active(); const confirmed = await readSaveObject(storage, owner, ref, sha, bytes.length, mimeType); active();
  if (!confirmed) throw failure ?? new Error("The upload could not be confirmed. Retry saving when storage is available.");
}
