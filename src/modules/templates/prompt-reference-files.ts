import { createHash } from "node:crypto";
import { recoverPromptReference, reconcilePromptReferences } from "./prompt-reference-recovery";
import { NextResponse } from "next/server";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { PresetReferenceImage } from "@/modules/generation/types";
import type { StoredObjectRef } from "@/modules/storage/storage-provider";
import { planPromptReferenceUpload, deletePromptReferenceObject } from "./prompt-reference-storage";
import { maxPromptReferenceImageBytes } from "./prompt-template-limits";

type Admin = ReturnType<typeof createAdminClient>;
export type PreparedPromptReference = { index: number; reference: PresetReferenceImage; pending?: true };
export type PromptReferenceFile = {
  id: string; user_id: string; name: string; mime_type: PresetReferenceImage["mimeType"]; size_bytes: number;
  upload_context?: Record<string, unknown>;
  state: "uploading" | "available" | "deleting"; storage_ref: StoredObjectRef | null; cleanup_token?: string | null; lease_until?: string | null; created_at?: string;
};
export class PromptReferenceError extends Error {
  constructor(message: string, public preparedReferences: PreparedPromptReference[] = [], public status = 502) { super(message); }
}
export function referenceFromFile(file: PromptReferenceFile): PresetReferenceImage {
  return { assetId: file.id, src: `/api/prompt-references/${file.id}`, name: file.name, mimeType: file.mime_type, size: file.size_bytes };
}
export async function getPromptReferenceFile(admin: Admin, ownerId: string, id: string) {
  const { data, error } = await admin.from("prompt_reference_files")
    .select("id,user_id,name,mime_type,size_bytes,state,storage_ref,upload_context").eq("id", id).eq("user_id", ownerId).maybeSingle();
  if (error) throw new PromptReferenceError("Unable to load reference ownership. Check the prompt storage database migration.", [], 503);
  return data as PromptReferenceFile | null;
}

export async function preparePromptReferences(admin: Admin, ownerId: string, input: PresetReferenceImage[]) {
  const references: PresetReferenceImage[] = [];
  const preparedReferences: PreparedPromptReference[] = [];
  try {
    for (const [index, image] of input.entries()) {
      const idFromSource = image.src?.match(/^\/api\/prompt-references\/([a-f0-9-]{36})$/i)?.[1];
      const existingId = image.assetId ?? idFromSource;
      if (existingId) {
        let file = await getPromptReferenceFile(admin, ownerId, existingId);
        if (file && image.dataUrl && file.upload_context?.sha256 !== createHash("sha256").update(Buffer.from(image.dataUrl.slice(image.dataUrl.indexOf(",") + 1), "base64")).digest("hex")) {
          throw new Error("This image differs from its upload journal. Reattach it to start a new upload.");
        }
        if (file?.state === "uploading") {
          file = await recoverPromptReference(admin, file);
          if (!file) throw new Error("The reference upload is still unconfirmed. Wait and retry, or reattach the image to start a new upload.");
        }
        if (!file || file.state !== "available" || !file.storage_ref) throw new Error("This reference is no longer available. Reattach the image.");
        const reference = referenceFromFile(file);
        references.push(reference);
        preparedReferences.push({ index, reference });
        continue;
      }
      if (!image.dataUrl) throw new Error("Reattach this image before saving it to prompt storage.");
      const id = crypto.randomUUID();
      const bytes = Buffer.from(image.dataUrl.slice(image.dataUrl.indexOf(",") + 1), "base64");
      if (!bytes.length || bytes.length > maxPromptReferenceImageBytes) throw new Error("The reference image is empty or too large.");
      const plan = await planPromptReferenceUpload(admin, ownerId, id, image.mimeType);
      // Journal the intent before the remote upload. Never erase an unknown
      // remote outcome simply because a receipt or prompt acknowledgement failed.
      const { error: intentError } = await admin.from("prompt_reference_files").insert({
        id, user_id: ownerId, name: image.name, mime_type: image.mimeType, size_bytes: bytes.length,
        state: "uploading", upload_context: { ...plan.context, sha256: createHash("sha256").update(bytes).digest("hex") },
      });
      if (intentError) throw new PromptReferenceError("Unable to record the reference upload. Check the prompt storage database migration.", [], 503);
      preparedReferences.push({ index, reference: { assetId: id, src: `/api/prompt-references/${id}`, name: image.name, mimeType: image.mimeType, size: bytes.length }, pending: true });
      const ref = await plan.upload(bytes);
      const receipt = { storage_ref: ref, state: "available" };
      const persist = () => admin.from("prompt_reference_files").update(receipt)
        .eq("id", id).eq("user_id", ownerId).in("state", ["uploading", "available"])
        .select("id,user_id,name,mime_type,size_bytes,state,storage_ref").maybeSingle();
      let result = await persist();
      // Repeating this exact receipt is safe if the first acknowledgement was lost.
      if (result.error || !result.data) result = await persist();
      if (result.error || !result.data) throw new Error("The image was uploaded, but its receipt could not be confirmed. The existing prompt is unchanged.");
      const reference = referenceFromFile(result.data as PromptReferenceFile);
      preparedReferences.pop();
      references.push(reference);
      preparedReferences.push({ index, reference });
    }
    return { references, preparedReferences };
  } catch (error) {
    throw new PromptReferenceError(
      error instanceof Error ? error.message : "Unable to save reference images.",
      preparedReferences, error instanceof PromptReferenceError ? error.status : 502,
    );
  }
}

export function promptReferenceFailure(error: unknown, preparedReferences: PreparedPromptReference[] = []) {
  const failure = error instanceof PromptReferenceError ? error : new PromptReferenceError("Unable to save reference images.", preparedReferences);
  return NextResponse.json({ error: failure.message, preparedReferences: failure.preparedReferences }, { status: failure.status });
}

export async function cleanupPromptReferences(admin: Admin, ownerId: string) {
  await reconcilePromptReferences(admin, ownerId).catch(error => console.error("Prompt reference reconciliation unavailable", error));
  const { data, error } = await admin.rpc("claim_unused_prompt_references", { p_user_id: ownerId });
  if (error) throw new PromptReferenceError("Unable to check unused references. Check the prompt storage database migration.", [], 503);
  let deleted = 0, pending = 0;
  for (const file of (data ?? []) as PromptReferenceFile[]) {
    if (file.user_id !== ownerId || file.state !== "deleting" || !file.cleanup_token) { pending++; continue; }
    let removed = false;
    try {
      if (!file.storage_ref) throw new Error("Missing receipt.");
      await deletePromptReferenceObject(ownerId, file.storage_ref);
      removed = true;
    } catch {}
    try {
      const finish = await admin.rpc("finish_prompt_reference_cleanup", {
        p_user_id: ownerId, p_id: file.id, p_token: file.cleanup_token, p_deleted: removed,
      });
      if (!removed || finish.error) pending++;
      else deleted++;
    } catch {
      pending++;
    }
  }
  return { deleted, pending };
}
