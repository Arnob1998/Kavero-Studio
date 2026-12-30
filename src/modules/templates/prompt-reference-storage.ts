import { ownerStorageProvider } from "@/modules/storage/preference";
import { maxPromptReferenceImageBytes } from "./prompt-template-limits";
import { readBoundedStorageData } from "@/modules/storage/bounded-read";
import type { createAdminClient } from "@/lib/supabase/admin";
import { prepareDrivePromptReference, readDrivePromptReference, deleteDrivePromptReference } from "@/modules/storage/providers/google-drive/prompt-reference-storage";
import { resolveRuntimeManagedStorageBackend, getRuntimeManagedStorageDispatchDependencies } from "@/modules/storage/managed/runtime";
import { readStorageObject, deleteStorageObjects } from "@/modules/storage/dispatch/storage-object-dispatch";
import { StorageError, type StoredObjectRef } from "@/modules/storage/storage-provider";

export async function planPromptReferenceUpload(
  admin: ReturnType<typeof createAdminClient>, ownerId: string, id: string, mimeType: string,
) {
  const extension = mimeType.split("/")[1];
  const name = `prompt-reference-${id}.${extension}`;
  const provider = await ownerStorageProvider(ownerId, admin);
  if (provider === "google-drive") return prepareDrivePromptReference(ownerId, name, mimeType);
  if (provider !== "kavero-managed") throw new Error("The configured prompt reference storage provider is unsupported.");
  const managed = resolveRuntimeManagedStorageBackend({ admin });
  if (!managed.ok) throw new Error("Managed reference storage is not configured.");
  const status = await managed.backend.ensureReady({ userId: ownerId, purpose: "prompt-reference" });
  if (!status.ready) throw new Error("Managed reference storage is not ready.");
  const objectKey = `users/${ownerId}/prompt-reference/${name}`;
  const ref: StoredObjectRef = {
    providerId: "kavero-managed", kind: "managed", purpose: "prompt-reference", objectKey,
    bucket: "kavero-prompt-references", path: objectKey, status: "available", version: 1,
    metadata: { backendProviderId: managed.backend.id, name, contentType: mimeType },
  };
  return {
    context: { providerId: "kavero-managed", backendProviderId: managed.backend.id, objectKey, name, ref },
    async upload(bytes: Uint8Array) {
      const object = await managed.backend.uploadObject({
        userId: ownerId, purpose: "prompt-reference", name, mimeType, data: bytes, metadata: { objectKey },
      });
      if (object.ref.providerId !== ref.providerId || object.ref.objectKey !== ref.objectKey
        || object.ref.bucket !== ref.bucket || object.ref.path !== ref.path
        || object.ref.metadata?.backendProviderId !== ref.metadata?.backendProviderId) {
        throw new Error("The reference upload returned an unexpected storage receipt.");
      }
      return ref;
    },
  };
}

export async function readPromptReferenceObject(ownerId: string, ref: StoredObjectRef): Promise<BodyInit> {
  if (ref.providerId === "google-drive") {
    const response = await readDrivePromptReference(ownerId, ref);
    if (response.status === 404) throw new StorageError("Reference file is missing.", { code: "missing", providerId: "google-drive" });
    if (!response.ok || !response.body) throw new Error("Unable to read this Drive reference.");
    return new Uint8Array(await readBoundedStorageData(response.body, maxPromptReferenceImageBytes)).buffer;
  }
  const dependencies = getRuntimeManagedStorageDispatchDependencies();
  if (!dependencies.ok) throw new Error("Managed reference storage is not configured.");
  const result = await readStorageObject({ userId: ownerId, ref, maxBytes: maxPromptReferenceImageBytes, dependencies: dependencies.dependencies });
  if (!result.ok) {
    if (result.reason === "missing") throw new StorageError("Reference file is missing.", { code: "missing", providerId: "kavero-managed" });
    throw new Error("Unable to read the stored reference.");
  }
  const data = result.object.data;
  if (data instanceof Uint8Array) return new Uint8Array(data).buffer;
  return data;
}

export async function deletePromptReferenceObject(ownerId: string, ref: StoredObjectRef) {
  if (ref.providerId === "google-drive") return deleteDrivePromptReference(ownerId, ref);
  const dependencies = getRuntimeManagedStorageDispatchDependencies();
  if (!dependencies.ok) throw new Error("Managed reference storage is not configured.");
  const result = await deleteStorageObjects({ userId: ownerId, refs: [ref], dependencies: dependencies.dependencies });
  if (!result.ok || result.deleted !== 1) throw new Error("Unable to remove an unused reference.");
}
