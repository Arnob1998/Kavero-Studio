import { createHash } from "node:crypto";
import { revision } from "../persistence/recovery";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { GenerationRun } from "../types";

export type SubmissionStatus = {
  ownerId: string; clientRunId: string; submissionId: string;
  revision?: string;
  expectedCount?: number;
  variants: Array<{ outputIds?: string[]; variant: number; state: "queued" | "dispatched" | "received" | "unknown" | "cancelled" }>;
  outputs: Array<{ imageId: string; outputId: string; variant: number; mimeType: string;
    state: "pending" | "saving" | "failed" | "saved" | "deleted"; contentUrl?: string }>;
  run: Omit<GenerationRun, "images" | "saveRecovery"> | null;
};
const headers = { "Cache-Control": "private, no-store" };
export async function generationSubmissionStatus(request: Request) {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return Response.json({ error: "Sign in to check generation status." }, { status: 401, headers });
  const key = new URL(request.url).searchParams.get("clientRunId");
  if (!key || key.length > 200) return Response.json({ error: "A submission ID is required." }, { status: 400, headers });
  if (request.headers.get("x-kavero-generation-owner") !== user.id) return Response.json({ error: "Generation account changed." }, { status: 409, headers });
  try {
    const admin = createAdminClient();
    const submission = await admin.from("generation_submissions").select("id,owner_id,client_key,created_at,variant_count")
      .eq("owner_id", user.id).eq("client_key", key).maybeSingle();
    if (submission.error) throw submission.error;
    if (!submission.data) return Response.json({ error: "No confirmed submission was found. No generation was started by this status check." }, { status: 404, headers });
    const id = submission.data.id as string;
    const [variants, outputs, batch] = await Promise.all([
      admin.from("generation_submission_variants").select("variant,state,outputs").eq("owner_id", user.id).eq("submission_id", id).order("variant"),
      admin.from("generation_save_outputs").select("id,output_id,variant,mime_type,state").eq("owner_id", user.id).eq("batch_id", id).order("variant"),
      admin.from("generation_save_batches").select("run_metadata,state").eq("owner_id", user.id).eq("id", id).maybeSingle(),
    ]);
    if (variants.error || outputs.error || batch.error) throw new Error("Status unavailable.");
    const metadata = batch.data?.run_metadata;
    const settings = metadata?.settings ?? {};
    const result: SubmissionStatus = {
      ownerId: user.id, clientRunId: key, submissionId: id,
      expectedCount: submission.data.variant_count,
      variants: (variants.data ?? []).map(v => ({ variant: v.variant, state: v.state,
        ...(v.state === "received" && Array.isArray(v.outputs) ? { outputIds: v.outputs.map((item: { id: string }) => item.id) } : {}) })),
      outputs: (outputs.data ?? []).map(o => ({ imageId: o.id, outputId: o.output_id, variant: o.variant, mimeType: o.mime_type,
        state: batch.data?.state === "deleted" ? "deleted" : o.state,
        ...(o.state === "saved" && batch.data?.state !== "deleted" ? { contentUrl: `/api/gallery/images/${encodeURIComponent(o.id)}/content` } : {}) })),
      run: metadata ? { id, prompt: metadata.prompt, model: metadata.model_id, modelLabel: metadata.model_label, kind: "image",
        text: metadata.generated_text ?? "", referenceImages: [], createdAt: submission.data.created_at,
        warnings: [], settings: { model: metadata.model_id, count: String(settings.count ?? 1), thinking: settings.thinking ?? "balanced",
          aspect: settings.aspectRatio ?? "auto", quality: settings.imageSize ?? "1K", providerQuality: settings.quality ?? "auto", background: settings.background ?? "auto" } } : null,
    };
    // Whitelist only: runner/dispatch tokens, destinations and object mappings stay private.
    result.revision = createHash("sha256").update(revision(result)).digest("hex");
    return Response.json(result, { headers });
  } catch { return Response.json({ error: "Generation status is unavailable. Do not repeat this submission." }, { status: 503, headers }); }
}
