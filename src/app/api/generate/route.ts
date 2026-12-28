import { requireEvidence } from "@/modules/model-providers/server/operation-evidence";
import { checkGenerationRate } from "@/lib/generation-rate";
import { createClient } from "@/lib/supabase/server";
import { executeGeneration, jsonError, loadImageModelSelection, parseGenerateInput, staleModelSelectionResponse } from "@/modules/generation/services/execute-generation";
import { enqueueGeneration } from "@/modules/generation/services/generation-queue";
import { queueEnabled } from "@/modules/generation/services/queue-config";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request): Promise<Response> {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return jsonError("Sign in to generate images.", 401);
  }

  const expectedOwner = request.headers.get("x-kavero-generation-owner");
  if (expectedOwner && expectedOwner !== user.id) return jsonError("Generation account changed. No new work was started.", 409);
  const limited = checkGenerationRate(user.id, process.env.KAVERO_GENERATE_REQUESTS_PER_MINUTE);
  if (limited) return limited;

  const selection = await loadImageModelSelection({ supabase, userId: user.id });
  if (!selection) return jsonError("Unable to load image generation model settings.", 500);
  if (request.headers.get("Prefer") === "respond-async" && queueEnabled()) {
    if (expectedOwner !== user.id) return jsonError("Check your account before queueing.", 409);
    const parsed = await parseGenerateInput(request);
    if ("response" in parsed) return parsed.response;
    if (parsed.input.modelAlias !== selection.modelAlias) return staleModelSelectionResponse(selection);
    const blocked = await requireEvidence({alias:selection.modelAlias, operation:"text-to-image", settings:parsed.input}, undefined, {userId:user.id});
    if (blocked) return blocked;
    return enqueueGeneration(user.id, parsed.input);
  }
  return executeGeneration(request, user.id, selection);
}
