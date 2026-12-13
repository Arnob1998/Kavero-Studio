import { NextResponse } from "next/server";
import { parseLibraryPage, libraryPage, promptCursorFilter } from "@/lib/library-pagination";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { preparePromptReferences, promptReferenceFailure, type PreparedPromptReference } from "@/modules/templates/prompt-reference-files";
import { promptTemplateSchema, promptTemplateColumns, promptTemplateSummaryColumns } from "@/modules/templates/prompt-template-contract";

export async function GET(request?: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const expectedOwner = request?.headers.get("X-Kavero-Owner");
  if (expectedOwner && expectedOwner !== user.id) return NextResponse.json({ error: "Prompt account changed." }, { status: 409 });

  let page;
  try { page = parseLibraryPage(request, "prompts"); }
  catch { return NextResponse.json({ error: "Invalid prompt page." }, { status: 400 }); }
  const load = () => {
    if (page.search) return supabase.rpc("search_prompt_summaries", {
      p_user_id: user.id, p_query: page.search, p_limit: page.limit + 1,
      p_sort_order: page.cursor?.sort ?? null, p_created_at: page.cursor?.time ?? null, p_id: page.cursor?.id ?? null,
    });
    let query = supabase.from("prompt_templates").select(promptTemplateSummaryColumns)
      .eq("user_id", user.id).order("sort_order", { ascending: true })
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(page.limit + 1);
    if (page.cursor) query = query.or(promptCursorFilter(page.cursor));
    return query;
  };
  const { data, error } = await load();

  if (error) {
    return NextResponse.json({ error: "Unable to load prompt templates." }, { status: 500 });
  }

  const result = libraryPage(data ?? [], page.limit, "prompts", page.search);
  return NextResponse.json({ ownerId: user.id, promptTemplates: result.items, nextCursor: result.nextCursor }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const parsed = promptTemplateSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid prompt template." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const expectedOwner = request?.headers.get("X-Kavero-Owner");
  if (expectedOwner && expectedOwner !== user.id) return NextResponse.json({ error: "Prompt account changed." }, { status: 409 });

  let references = parsed.data.referenceImages ?? [];
  let preparedReferences: PreparedPromptReference[] = [];
  if (references.length) {
    try {
      const prepared = await preparePromptReferences(createAdminClient(), user.id, references);
      references = prepared.references;
      preparedReferences = prepared.preparedReferences;
    } catch (error) { return promptReferenceFailure(error); }
  }
  const { data, error } = await supabase
    .from("prompt_templates")
    .insert({
      user_id: user.id,
      name: parsed.data.name,
      prompt: parsed.data.prompt,
      thumbnail_icon: parsed.data.thumbnailIcon ?? null,
      reference_images: references,
      sort_order: parsed.data.sortOrder ?? 0,
    })
    .select(promptTemplateColumns)
    .single();

  if (error) {
    return NextResponse.json({ error: "Unable to save prompt template. Uploaded references are retained for retry.", preparedReferences }, { status: 500 });
  }

  return NextResponse.json({ promptTemplate: data });
}
