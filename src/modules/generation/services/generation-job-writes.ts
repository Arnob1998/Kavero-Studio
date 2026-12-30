import type { createAdminClient } from "@/lib/supabase/admin";
import type { GenerateApiResponse } from "../types";

type Admin = ReturnType<typeof createAdminClient>;
type Claim = { id: string; owner_id: string };

export function claimedJobWrites(admin: Admin, job: Claim, runner: string) {
  const update = (values: Record<string, unknown>) => admin.from("generation_jobs").update(values)
    .eq("id", job.id).eq("owner_id", job.owner_id).eq("runner", runner).is("finished_at", null);
  const release = () => ({ payload: null, runner: null, finished_at: new Date().toISOString() });
  return {
    heartbeat: () => update({ heartbeat: new Date().toISOString() }).select("cancel_requested")
      .abortSignal(AbortSignal.timeout(8000)).maybeSingle(),
    saving: () => update({ state: "saving" }).abortSignal(AbortSignal.timeout(5000)),
    interrupt: () => update({ state: "interrupted", ...release() }),
    finish(state: "completed" | "partial" | "failed", body: Partial<GenerateApiResponse>, status: number) {
      const receipt = body.saveRecovery;
      if (receipt && receipt.ownerId !== job.owner_id) throw new Error("Unconfirmed save owner");
      return update({
        state, result: JSON.stringify(body), http_status: status, batch_id: receipt?.batchId ?? null, ...release(),
      });
    },
  };
}

export function settlePartialJob(admin: Admin, owner: string, jobId: string, batch: string, body: GenerateApiResponse) {
  if (body.saveRecovery?.ownerId !== owner || body.saveRecovery.batchId !== batch) return;
  const complete = new Set(body.images.map(image => image.variant)).size === body.settings.count;
  return admin.from("generation_jobs").update({ result: JSON.stringify(body), state: complete ? "completed" : "partial" })
    .eq("owner_id", owner).eq("id", jobId).eq("batch_id", batch).eq("state", "partial");
}
