import { createAdminClient } from "@/lib/supabase/admin";
import { googleDriveFailure } from "@/lib/google-drive-errors";
import type { PersistGeneratedImagesInput, PersistGeneratedImagesDependencies, PersistGeneratedImagesResult } from "./persist-generated-images";
import { saveSummary, type SaveOutput, type SaveBatch, type GenerationSaveRecovery } from "./save-contract";
import { resolveSaveStorage, createSaveMapping, ensureSaveObject, bytesSHA } from "./save-storage";

type Admin = ReturnType<typeof createAdminClient>;
export async function loadSaveOutput(admin: Admin, owner: string, imageId: string): Promise<SaveOutput | null> {
  const result = await admin.from("generation_save_outputs").select("*").eq("id", imageId).eq("owner_id", owner).maybeSingle();
  if (result.error) throw new Error("Save status is unavailable. Check the generated-save migration.");
  return result.data as SaveOutput | null;
}
async function loadBatch(admin: Admin, owner: string, id: string): Promise<SaveBatch> {
  const result = await admin.from("generation_save_batches").select("*").eq("id", id).eq("owner_id", owner).maybeSingle();
  if (result.error || !result.data) throw new Error("Save status is unavailable.");
  return result.data as SaveBatch;
}
async function checkpoint(admin: Admin, output: SaveOutput, action: string, mapping?: SaveOutput["object_mapping"]) {
  const result = await admin.rpc("checkpoint_generation_save", { p_owner: output.owner_id, p_image: output.id,
    p_token: output.attempt_token, p_action: action, p_mapping: mapping ?? null });
  if (result.error) throw new Error("Save status is unavailable. The existing output has been retained.");
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as SaveOutput;
  if (!row || row.id !== output.id || row.owner_id !== output.owner_id) throw new Error("Save status is unavailable.");
  return row;
}
function friendly(error: unknown) {
  if (error instanceof Error && /^(Restore the original|Connect Google Drive|The stored file|The upload could not|The original storage)/.test(error.message)) return error.message;
  return googleDriveFailure(error, "Saving could not be confirmed. Your image is still available to download. Retry saving when storage reconnects.").message;
}
export async function attemptGeneratedSave(admin: Admin, owner: string, imageId: string, bytes: Buffer,
  dependencies: PersistGeneratedImagesDependencies = {}) {
  let output = await loadSaveOutput(admin, owner, imageId);
  if (!output) return { status: 404, error: "Save not found." };
  if (output.state === "saved" || output.state === "deleted") return { status: output.state === "deleted" ? 410 : 200, save: saveSummary(output) };
  if (bytes.length !== Number(output.size_bytes) || bytesSHA(bytes) !== output.sha256) return { status: 409, error: "These bytes do not match the original generated output." };
  const batch = await loadBatch(admin, owner, output.batch_id);
  const token = crypto.randomUUID();
  const claimed = await admin.rpc("claim_generation_save", { p_owner: owner, p_image: imageId, p_token: token });
  if (claimed.error) return { status: 503, error: "Saving is unavailable. Your output has been retained." };
  output = (Array.isArray(claimed.data) ? claimed.data[0] : claimed.data) as SaveOutput;
  if (!output || output.id !== imageId || output.owner_id !== owner) throw new Error("Save status is unavailable.");
  if (output.state === "saved" || output.state === "deleted") return { status: output.state === "deleted" ? 410 : 200, save: saveSummary(output) };
  if (output.attempt_token !== token) return { status: 202, save: saveSummary(output), error: "A save is already in progress. Check again shortly." };
  let lost = false, renewing = false;
  const deadline = Date.now() + 90_000;
  const active = () => { if (lost || Date.now() >= deadline) throw new Error("Save attempt expired."); };
  const heartbeat = setInterval(() => {
    if (renewing || lost) return;
    if (Date.now() >= deadline) { lost = true; return; }
    renewing = true;
    void checkpoint(admin, output!, "renew").catch(() => { lost = true; }).finally(() => { renewing = false; });
  }, 20_000);
  try {
    const storage = await resolveSaveStorage(owner, admin, batch.destination, dependencies);
    active();
    if (!output.object_mapping) output = await checkpoint(admin, output, "mapping", await createSaveMapping(batch, output, storage));
    const mapping = output.object_mapping!;
    active();
    await ensureSaveObject(storage, owner, mapping.imageRef, bytes, output.mime_type, active);
    await ensureSaveObject(storage, owner, mapping.metadataRef, Buffer.from(mapping.metadataBody), "application/json", active);
    await resolveSaveStorage(owner, admin, batch.destination, dependencies);
    active(); output = await checkpoint(admin, output, "finish");
    return { status: 200, save: saveSummary(output) };
  } catch (error) {
    // A lost publication acknowledgement must not turn a saved receipt into a
    // failure or cause deletion/re-upload. Always re-read before marking failure.
    try {
      const latest = await loadSaveOutput(admin, owner, imageId);
      if (latest?.state === "saved" || latest?.state === "deleted") return { status: latest.state === "deleted" ? 410 : 200, save: saveSummary(latest) };
    } catch { /* Keep the unknown outcome and its original IDs. */ }
    try { output = await checkpoint(admin, output, "fail"); } catch { /* A newer lease or deletion owns the record. */ }
    return { status: 503, save: saveSummary(output), error: friendly(error) };
  } finally { clearInterval(heartbeat); }
}

export async function persistDurableGeneratedImages(input: PersistGeneratedImagesInput, dependencies: PersistGeneratedImagesDependencies = {}): Promise<PersistGeneratedImagesResult> {
  const admin = createAdminClient();
  const fallback: PersistGeneratedImagesResult = { saved: 0, warning: "Generated images are ready, but saving is unavailable. Download them to keep them, and ask your instance administrator to check storage and setup.", storageLabel: "storage", generationId: null, generatedImageIds: [] };
  try {
    // Register the original identity even while offline. The leased attempt verifies
    // the account or volume before any upload, and remains retryable on mismatch.
    if (input.destination === null) return fallback;
    const destination = input.destination ?? (await resolveSaveStorage(input.userId, admin, undefined, dependencies)).destination;
    const batchId = input.saveIdentity?.batchId ?? crypto.randomUUID();
    const outputs = input.images.map(image => {
      const prefix = `data:${image.mimeType};base64,`;
      if (!image.dataUrl.startsWith(prefix)) throw new Error("Invalid generated output.");
      const bytes = Buffer.from(image.dataUrl.slice(prefix.length), "base64");
      if (!bytes.length) throw new Error("Invalid generated output.");
      const id = input.saveIdentity ? input.saveIdentity.imageIds[image.id] : crypto.randomUUID();
      if (!id) throw new Error("Generated save identity is incomplete.");
      return { id, outputId: image.id, variant: image.variant, mimeType: image.mimeType, sizeBytes: bytes.length, sha256: bytesSHA(bytes) };
    });
    const result = await admin.rpc("register_generation_save", { p_owner: input.userId, p_batch: batchId,
      p_run: JSON.parse(JSON.stringify({ prompt: input.prompt, model_id: input.model, model_label: input.modelLabel,
        settings: input.settings, generated_text: input.text || null, reference_images: input.referenceImages.map(ref => ({ name: ref.name ?? "Reference image", mimeType: ref.mimeType })) })),
      p_destination: destination, p_outputs: outputs });
    let registered = result.data as SaveOutput[] | null;
    if (result.error || !registered?.length) {
      const lookup = await admin.from("generation_save_outputs").select("*").eq("batch_id", batchId).eq("owner_id", input.userId).order("variant");
      if (lookup.error || lookup.data?.length !== outputs.length) return fallback;
      registered = lookup.data as SaveOutput[];
    }
    if (!registered || registered.length !== outputs.length || registered.some(row => row.owner_id !== input.userId || row.batch_id !== batchId
      || !outputs.some(expected => expected.id === row.id && expected.outputId === row.output_id && expected.sha256 === row.sha256))) return fallback;
    const recovery: GenerationSaveRecovery = { ownerId: input.userId, batchId, outputs: registered.map(saveSummary) };
    // Serial persistence keeps memory and provider work bounded independently of
    // model execution. Retries never call a model or resend another output.
    for (const descriptor of outputs) {
      const image = input.images.find(image => image.id === descriptor.outputId)!;
      try {
        const saved = await attemptGeneratedSave(admin, input.userId, descriptor.id, Buffer.from(image.dataUrl.split(",")[1], "base64"), dependencies);
        if (saved.save) recovery.outputs = recovery.outputs.map(item => item.imageId === saved.save.imageId ? saved.save : item);
      } catch (error) { console.error("Generated save confirmation unavailable", { imageId: descriptor.id, error }); }
    }
    const ids = recovery.outputs.filter(output => output.state === "saved").map(output => output.imageId);
    return { saved: ids.length, warning: ids.length === outputs.length ? null : "Some images have not been saved yet. Download them or retry saving without generating again.",
      storageLabel: destination.providerId === "google-drive" ? "Google Drive" : "Kavero storage", generationId: ids.length ? batchId : null, generatedImageIds: ids, recovery };
  } catch (error) { console.error("Unable to prepare durable generated save", error); return fallback; }
}
