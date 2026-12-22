import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanupPromptReferences, promptReferenceFailure } from "@/modules/templates/prompt-reference-files";

export const runtime = "nodejs";
export async function POST() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try { return NextResponse.json(await cleanupPromptReferences(createAdminClient(), user.id)); }
  catch (failure) { return promptReferenceFailure(failure); }
}
