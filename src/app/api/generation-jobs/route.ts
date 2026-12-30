import { reconcileOutputs } from "@/modules/generation/services/generation-queue";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { GenerateApiResponse } from "@/modules/generation/types";

const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
const unavailable = () => reply({ error: "Queue unavailable. Check again before submitting." }, 503);

async function jobs(request: Request, cancel: boolean) {
  const { data: { user }, error } = await (await createClient()).auth.getUser();
  if (!user || error) return reply({ error: "Sign in to view jobs." }, 401);
  if (request.headers.get("X-Kavero-Owner") !== user.id) return reply({ error: "Account changed." }, 409);
  const owner = user.id;
  const admin = createAdminClient();
  const id = new URL(request.url).searchParams.get("id");
  if (id === null && !cancel) {
    const health = await admin.rpc("generation_worker_available");
    const result = await admin.from("generation_jobs").select("id,client_key,label,state,cancel_requested,created_at,finished_at")
      .eq("owner_id", owner).order("finished_at", { ascending: false, nullsFirst: true }).order("created_at", { ascending: false }).limit(24);
    return result.error ? unavailable() : reply({ owner, jobs: result.data, workerAvailable: !health.error && health.data === true });
  }
  if (!id || !z.string().uuid().safeParse(id).success) return reply({ error: "Invalid job." }, 400);
  if (cancel) {
    const result = await admin.rpc("cancel_generation_job", { p_owner: owner, p_id: id });
    if (result.error) return unavailable();
    return result.data ? reply({ owner, state: result.data }) : reply({ error: "Job finished or saving." }, 409);
  }
  const result = await admin.from("generation_jobs").select("id,state,client_key,created_at,result,http_status,finished_at")
    .eq("owner_id", owner).eq("id", id).maybeSingle();
  if (result.error) return unavailable();
  const job = result.data;
  if (!job) return reply({ error: "Job expired. Check Gallery and submission status." }, 404);
  if (!job.finished_at) return reply({ owner, state: job.state }, 202);
  if (!job.result) return reply({ error: job.state === "cancelled" ? "Cancelled before generation." :
    "Generation interrupted. Check Gallery and submission status before starting again." }, 409);
  const body = JSON.parse(job.result);
  if (job.http_status !== 200) return reply(body, job.http_status);
  const payload = body as GenerateApiResponse;
  // A save retry or deletion may have superseded the worker's snapshot.
  if (payload.saveRecovery) {
    if (!await reconcileOutputs(admin, owner, payload)) return unavailable();
    if (!payload.images.length) return reply({ error: "This result was removed." }, 410);
  }
  return reply({ ...body, owner, clientRunId: job.client_key, createdAt: job.created_at });
}

export async function GET(request: Request) { return jobs(request, false); }
export async function DELETE(request: Request) { return jobs(request, true); }
