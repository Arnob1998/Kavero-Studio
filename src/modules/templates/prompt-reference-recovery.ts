import { createHash } from "node:crypto";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { PromptReferenceFile } from "./prompt-reference-files";
import type { StoredObjectRef } from "@/modules/storage/storage-provider";
import { readPromptReferenceObject } from "./prompt-reference-storage";
import { verifyDrivePromptReference } from "@/modules/storage/providers/google-drive/prompt-reference-storage";
import { maxPromptReferenceImageBytes } from "./prompt-template-limits";

type Admin = ReturnType<typeof createAdminClient>;

function plannedReference(file: PromptReferenceFile): StoredObjectRef | null {
  const context = file.upload_context;
  if (!context || typeof context.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(context.sha256)) return null;
  if (!Number.isSafeInteger(file.size_bytes) || file.size_bytes <= 0 || file.size_bytes > maxPromptReferenceImageBytes) return null;
  const ref = context.ref as StoredObjectRef | undefined;
  if (!ref || ref.purpose !== "prompt-reference" || ref.version !== 1 || ref.status !== "available") return null;
  const name = `prompt-reference-${file.id}.${file.mime_type.split("/")[1]}`;
  if (ref.metadata?.name !== name || ref.metadata?.contentType !== file.mime_type) return null;
  if (ref.providerId === "kavero-managed") {
    const key = `users/${file.user_id}/prompt-reference/${name}`;
    if (ref.kind !== "managed" || ref.objectKey !== key || ref.path !== key || ref.bucket !== "kavero-prompt-references"
      || !["supabase-storage", "local-filesystem"].includes(String(ref.metadata?.backendProviderId))) return null;
  } else if (ref.providerId === "google-drive") {
    if (ref.kind !== "connected" || typeof ref.objectKey !== "string" || !/^[A-Za-z0-9_-]{10,200}$/.test(ref.objectKey)
      || ref.externalId !== ref.objectKey || typeof ref.metadata?.driveAccountId !== "string"
      || typeof ref.metadata?.folderId !== "string" || !ref.metadata.folderId) return null;
  } else return null;
  return ref;
}

// Recovery only reads provider objects and CAS-updates the existing journal. It
// never recreates a missing object, inserts a row, or revives deletion claims.
export async function recoverPromptReference(admin: Admin, file: PromptReferenceFile): Promise<PromptReferenceFile | null> {
  if (file.state !== "uploading" || file.storage_ref) return null;
  const ref = plannedReference(file);
  if (!ref) return null; // Older journals have no proof; never infer identity.
  const token = crypto.randomUUID();
  const claim = await admin.rpc("claim_prompt_reference_recovery", {
    p_owner: file.user_id, p_reference: file.id, p_token: token,
  });
  if (claim.error || claim.data !== file.id) return null;
  try {
    const digest = String(file.upload_context!.sha256);
    const verified = ref.providerId === "google-drive"
      ? await verifyDrivePromptReference(file.user_id, ref, digest, file.size_bytes, file.mime_type)
      : await verifyManagedBytes(file.user_id, ref, digest, file.size_bytes);
    if (!verified) return null;
    const result = await admin.from("prompt_reference_files").update({
      storage_ref: ref, state: "available", unreferenced_at: new Date().toISOString(),
      cleanup_token: null, lease_until: null,
    }).eq("id", file.id).eq("user_id", file.user_id).eq("state", "uploading").eq("cleanup_token", token)
      .is("storage_ref", null).select("id,user_id,name,mime_type,size_bytes,state,storage_ref,upload_context").maybeSingle();
    if (result.error) return null;
    return result.data as PromptReferenceFile | null;
  } catch {
    return null; // Keep the journal and its lease/backoff on uncertain reads.
  }
}

async function verifyManagedBytes(ownerId: string, ref: StoredObjectRef, digest: string, expected: number) {
  const body = await readPromptReferenceObject(ownerId, ref);
  const reader = new Response(body).body?.getReader();
  if (!reader) return false;
  const hash = createHash("sha256");
  let size = 0;
  let expired = false;
  const timeout = setTimeout(() => { expired = true; void reader.cancel().catch(() => {}); }, 30_000);
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > expected) return false;
      hash.update(value);
    }
    return !expired && size === expected && hash.digest("hex") === digest;
  } finally {
    clearTimeout(timeout);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function reconcilePromptReferences(admin: Admin, ownerId: string) {
  const now = Date.now();
  const { data, error } = await admin.from("prompt_reference_files")
    .select("id,user_id,name,mime_type,size_bytes,state,storage_ref,upload_context")
    .eq("user_id", ownerId).eq("state", "uploading").not("upload_context->>sha256", "is", null)
    .lt("created_at", new Date(now - 120_000).toISOString())
    .or(`lease_until.is.null,lease_until.lt.${new Date(now).toISOString()}`)
    .order("created_at", { ascending: true }).limit(3);
  if (error) return;
  for (const file of (data ?? []) as PromptReferenceFile[]) {
    if (file.user_id === ownerId) await recoverPromptReference(admin, file);
  }
}
