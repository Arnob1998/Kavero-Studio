import { snapshotSaveDestination } from "../persistence/save-storage";
import type { GenerateApiResponse } from "../types";
import { queueEnabled } from "./queue-config";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { GenerateRequestInput } from "./generate-request";

export async function enqueueGeneration(owner: string, input: GenerateRequestInput) {
  const reply = (error: string, status: number) => Response.json({ error }, { status });
  if (!input.clientRunId) return reply("A stable generation ID is required.", 400);
  const original = JSON.stringify(input);
  const payload = JSON.stringify({ ...input, saveDestination: await snapshotSaveDestination(owner) });
  if (Buffer.byteLength(payload) > 32 * 1024 * 1024) return reply("Reduce the reference size. Queued requests support 32 MiB including encoding.", 413);
  const { data, error } = await createAdminClient().rpc("enqueue_generation_job", {
    p_owner: owner, p_key: input.clientRunId, p_label: input.prompt.slice(0, 100),
    p_hash: createHash("sha256").update(original).digest("hex"), p_payload: payload,
  });
  if (error?.message === "generation-worker-offline") {
    return Response.json({ error: "Generation is paused. Your request was not queued.", details: { code: "generation-worker-offline" } },
      { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "10" } });
  }
  if (error?.message === "queue-full") return reply("Queue full. Wait for existing jobs or recover unsaved results.", 429);
  if (error?.message === "job-conflict") return reply("This generation ID already has different settings.", 409);
  if (error || !data) return reply("Queue receipt unavailable. Check the queue before submitting again.", 503);
  return Response.json({ jobId: data, owner }, { status: 202, headers: { "Cache-Control": "private, no-store" } });
}

type Admin = ReturnType<typeof createAdminClient>;
export async function reconcileOutputs(admin: Admin, owner: string, payload: GenerateApiResponse) {
  if (!payload.saveRecovery || payload.saveRecovery.ownerId !== owner) return false;
  const rows = await admin.from("generation_save_outputs").select("id,state")
    .eq("owner_id", owner).eq("batch_id", payload.saveRecovery.batchId);
  if (rows.error) return false;
  for (const output of payload.saveRecovery.outputs) {
    output.state = rows.data.find(row => row.id === output.imageId)?.state ?? "deleted";
  }
  payload.images = payload.images.filter(image => {
    const output = payload.saveRecovery?.outputs.find(item => item.outputId === image.id);
    if (output?.state === "deleted") return false;
    if (output?.state === "saved") { image.dataUrl = ""; image.galleryId = output.imageId; }
    return true;
  });
  return true;
}

// A confirmed retry should release the temporary copy without waiting for expiry.
// Re-read all outputs to handle simultaneous retries and Gallery deletion.
export async function settleQueuedSave(admin: Admin, owner: string, batch: string) {
  if (!queueEnabled()) return;
  try {
    const result = await admin.from("generation_jobs").select("id,result").eq("owner_id", owner)
      .eq("batch_id", batch).eq("state", "partial").maybeSingle();
    if (!result.data?.result) return;
    const body: GenerateApiResponse = JSON.parse(result.data.result);
    if (!await reconcileOutputs(admin, owner, body) || !body.images.every(image => image.galleryId)) return;
    body.warnings = body.warnings.filter(message => !message.startsWith("Some images have not been saved yet."));
    const complete = new Set(body.images.map(image => image.variant)).size === body.settings.count;
    await admin.from("generation_jobs").update({ result: JSON.stringify(body), state: complete ? "completed" : "partial" })
      .eq("owner_id", owner).eq("id", result.data.id).eq("state", "partial");
  } catch { /* The save is authoritative. Expiry also cleans up temporary results. */ }
}
