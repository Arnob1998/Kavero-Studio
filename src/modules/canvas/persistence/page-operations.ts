import { NextResponse } from "next/server";
import { mapPage, jsonError } from "@/lib/canvas/api";
import type { createAdminClient } from "@/lib/supabase/admin";

export async function mutatePages(
  admin: ReturnType<typeof createAdminClient>,
  input: { ownerId: string; designId: string; action: "create" | "delete" | "duplicate"; pageId?: string; payload?: object },
) {
  const { data, error } = await admin.rpc("mutate_canvas_pages", {
    p_user_id: input.ownerId,
    p_design_id: input.designId,
    p_action: input.action,
    p_page_id: input.pageId ?? null,
    p_payload: input.payload ?? {},
  });
  if (error) return jsonError("Unable to change pages. Check that the canvas integrity database migration has been applied.", 503);
  if (data?.error === "last-page") return jsonError("Cannot delete the last page", 400);
  if (data?.error === "not-found") return jsonError("Not found", 404);
  if (!data) return jsonError("Unable to change pages.", 500);
  return NextResponse.json(input.action === "delete" ? { ok: true } : mapPage(data));
}
