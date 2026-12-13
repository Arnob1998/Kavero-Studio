import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { preparePromptReferences, promptReferenceFailure, type PreparedPromptReference } from "@/modules/templates/prompt-reference-files";
import { promptTemplateColumns, updatePromptTemplateSchema } from "@/modules/templates/prompt-template-contract";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const parsed = updatePromptTemplateSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid prompt template." }, { status: 400 });
  }
  if (parsed.data.referenceImages !== undefined && !parsed.data.expectedUpdatedAt) {
    return NextResponse.json({ error: "Reload this page before changing this prompt's reference images." }, { status: 428 });
  }

  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const expectedOwner = request.headers.get("X-Kavero-Owner");
  if (expectedOwner && expectedOwner !== user.id) return NextResponse.json({ error: "Prompt account changed." }, { status: 409 });
  const updatePayload: Record<string, unknown> = {};
  let preparedReferences: PreparedPromptReference[] = [];

  if (parsed.data.name !== undefined) updatePayload.name = parsed.data.name;
  if (parsed.data.prompt !== undefined) updatePayload.prompt = parsed.data.prompt;
  if (parsed.data.thumbnailIcon !== undefined) updatePayload.thumbnail_icon = parsed.data.thumbnailIcon;
  if (parsed.data.referenceImages !== undefined) {
    if (parsed.data.referenceImages.length) {
      // Avoid uploading into an already stale or inaccessible edit. The final
      // update still checks the version atomically after uploads finish.
      const current = await supabase.from("prompt_templates").select("id,updated_at")
        .eq("id", id).eq("user_id", user.id).eq("updated_at", parsed.data.expectedUpdatedAt!).maybeSingle();
      if (current.error) return NextResponse.json({ error: "Unable to check the prompt before uploading." }, { status: 500 });
      if (!current.data) return NextResponse.json({ error: "This prompt changed or was removed. Reload the page before saving." }, { status: 409 });
    }
    try {
      const prepared = parsed.data.referenceImages.length
        ? await preparePromptReferences(createAdminClient(), user.id, parsed.data.referenceImages)
        : { references: [], preparedReferences: [] };
      updatePayload.reference_images = prepared.references;
      preparedReferences = prepared.preparedReferences;
    } catch (error) { return promptReferenceFailure(error); }
  }
  if (parsed.data.sortOrder !== undefined) updatePayload.sort_order = parsed.data.sortOrder;

  const query = supabase
    .from("prompt_templates")
    .update(updatePayload)
    .eq("id", id)
    .eq("user_id", user.id);
  if (parsed.data.expectedUpdatedAt) query.eq("updated_at", parsed.data.expectedUpdatedAt);
  const { data, error } = await query.select(promptTemplateColumns).maybeSingle();

  if (error) {
    return NextResponse.json({ error: "Unable to update prompt template. Uploaded references are retained for retry.", preparedReferences }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "This prompt changed or was removed. Reload the page before saving.", preparedReferences }, { status: 409 });

  return NextResponse.json({ promptTemplate: data });
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const expectedOwner = request.headers.get("X-Kavero-Owner");
  if (expectedOwner && expectedOwner !== user.id) return NextResponse.json({ error: "Prompt account changed." }, { status: 409 });
  const { error } = await supabase.from("prompt_templates").delete().eq("id", id).eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: "Unable to delete prompt template." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const expectedOwner = request.headers.get("X-Kavero-Owner");
  if (expectedOwner && expectedOwner !== user.id) return NextResponse.json({ error: "Prompt account changed." }, { status: 409 });
  const { data, error } = await supabase.from("prompt_templates")
    .select(promptTemplateColumns).eq("id", id).eq("user_id", user.id).maybeSingle();
  if (error) return NextResponse.json({ error: "Unable to load prompt template." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ promptTemplate: data }, { headers: { "Cache-Control": "private, no-store" } });
}
