import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPromptReferenceFile, promptReferenceFailure } from "@/modules/templates/prompt-reference-files";
import { readPromptReferenceObject } from "@/modules/templates/prompt-reference-storage";
import { StorageError } from "@/modules/storage/storage-provider";

export const runtime = "nodejs";
export async function GET(_request: Request, context: { params: Promise<{ referenceId: string }> }) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { referenceId } = await context.params;
  if (!z.string().uuid().safeParse(referenceId).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const file = await getPromptReferenceFile(createAdminClient(), user.id, referenceId);
    if (!file || file.state !== "available" || !file.storage_ref) return NextResponse.json({ error: "Reference unavailable" }, { status: 404 });
    const body = await readPromptReferenceObject(user.id, file.storage_ref);
    return new Response(body, { headers: {
      "Content-Type": file.mime_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (failure) {
    if (failure instanceof StorageError && failure.code === "missing") return NextResponse.json({ error: "Reference file is missing." }, { status: 404 });
    if (failure instanceof StorageError && failure.code === "permission_denied") return NextResponse.json({ error: failure.message }, { status: 409 });
    return promptReferenceFailure(failure);
  }
}
