import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { executeGeneration, loadImageModelSelection } from "./execute-generation";
import { queueLimits } from "./queue-config";
import type { GenerateRequestInput } from "./generate-request";
import type { GenerateApiResponse } from "../types";

type Job = { id: string; owner_id: string; payload: string };
type Admin = ReturnType<typeof createAdminClient>;

export function compactResult(response: GenerateApiResponse, input: GenerateRequestInput) {
  const images = response.images.map(image => {
    const output = response.saveRecovery?.outputs.find(item => item.outputId === image.id);
    return output?.state === "saved" ? { ...image, dataUrl: "", galleryId: output.imageId } : image;
  });
  const complete = images.every(image => image.galleryId) && new Set(images.map(image => image.variant)).size === input.count;
  const { prompt, sourceGenerationId, sourceImageId, quality, background } = input;
  return { state: complete ? "completed" : "partial", body: { ...response, images, prompt, sourceGenerationId, sourceImageId, quality, background } };
}

async function processJob(admin: Admin, job: Job, runner: string) {
  const owner = job.owner_id;
  const controller = new AbortController();
  const update = (values: Record<string, unknown>) => admin.from("generation_jobs").update(values)
    .eq("id", job.id).eq("owner_id", owner).eq("runner", runner).is("finished_at", null);
  let checking = false;
  async function pulse() {
    if (checking) return;
    checking = true;
    try {
      const { data, error } = await update({ heartbeat: new Date().toISOString() }).select("cancel_requested")
        .abortSignal(AbortSignal.timeout(8000)).maybeSingle();
      if (error || !data || data.cancel_requested) controller.abort();
    } catch { controller.abort(); } finally { checking = false; }
  }
  const timer = setInterval(() => void pulse(), 2500);
  try {
    const { saveDestination, ...input }: GenerateRequestInput & { saveDestination?: import("../persistence/save-contract").SaveDestination | null } = JSON.parse(job.payload);
    await pulse();
    controller.signal.throwIfAborted();
    const selection = await loadImageModelSelection({ supabase: admin, userId: owner });
    if (!selection) throw new Error("Model unavailable");
    const request = new Request("http://localhost/api/generate", { method: "POST", body: JSON.stringify(input), signal: controller.signal });
    controller.signal.throwIfAborted();
    const response = await executeGeneration(request, owner, selection, async () => {
      // Saving a positive result takes precedence over a late stop request.
      try { await update({ state: "saving" }).abortSignal(AbortSignal.timeout(5000)); }
      catch { /* A progress update must never prevent saving an image. */ }
    }, saveDestination ?? null);
    const body = await response.json();
    // A transport failure after dispatch can still be billable. Never
    // present a provider's generic retry suggestion as safe in this case.
    if (!response.ok && (controller.signal.aborted || response.status >= 500 ||
        body.details?.code === "generation-submission-exists")) {
      throw new Error("Unconfirmed generation");
    }
    const outcome = response.ok ? compactResult(body, input) : { state: "failed", body };
    const result = JSON.stringify(outcome.body);
    const finished = await update({ state: outcome.state, result, http_status: response.status, batch_id: body.saveRecovery?.batchId ?? null,
      payload: null, runner: null, finished_at: new Date().toISOString() });
    if (finished.error) throw new Error("Result unavailable");
  } catch {
    // Do not replay an ambiguous provider call, including after losing the completion write.
    await update({ state: "interrupted", runner: null, payload: null, finished_at: new Date().toISOString() });
  } finally { clearInterval(timer); }
}

const runtime = globalThis as typeof globalThis & { kaveroQueueStarted?: boolean };
export function startGenerationWorker() {
  if (runtime.kaveroQueueStarted) return;
  const limits = queueLimits();
  const admin = createAdminClient();
  runtime.kaveroQueueStarted = true;
  let active = 0;
  async function tick() {
    let delay = 2500;
    try {
      do {
        const full = active >= limits.global;
        const runner = randomUUID();
        const { data, error } = await admin.rpc("claim_generation_job", {
          p_runner: runner, p_global: full ? 0 : limits.global, p_per_owner: limits.perOwner,
        }).abortSignal(AbortSignal.timeout(15000));
        if (error) throw new Error();
        const job = data?.[0] as Job | undefined;
        if (!job) break;
        active++;
        void processJob(admin, job, runner).catch(() => console.error("Queue completion unavailable"))
          .finally(() => { active--; });
      } while (active < limits.global);
    } catch {
      console.error("Generation queue unavailable. Check database connectivity and migrations.");
      delay = 15000;
    } finally { setTimeout(tick, delay).unref(); }
  }
  void tick();
}
