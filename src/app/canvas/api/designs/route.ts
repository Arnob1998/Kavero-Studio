import { NextResponse } from "next/server";
import { parseLibraryPage, libraryPage, timeCursorFilter } from "@/lib/library-pagination";
import { designSummaryColumns, toDesignSummary } from "@/modules/canvas/utils/design-summary";
import {
  designPayloadSchema,
  getCanvasUser,
  jsonError, canvasPayloadError,
  mapDesign,
  normalizeCanvasJson,
  requireCanvasAccess,
  requireCanvasAdmin,
} from "@/lib/canvas/api";

export async function GET(request?: Request) {
  const user = await getCanvasUser(request);
  if (!user) return jsonError("Unauthorized", 401);
  const access = await requireCanvasAccess(user.id);
  if (access.response) return access.response;

  const { admin, response } = requireCanvasAdmin();
  if (!admin) return response;

  let page;
  try { page = parseLibraryPage(request, "designs"); }
  catch { return jsonError("Invalid design page.", 400); }
  let query = admin
    .from("canvas_designs")
    .select(designSummaryColumns)
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(page.limit + 1);
  if (page.cursor) query = query.or(timeCursorFilter("updated_at", page.cursor));
  const { data, error } = await query;

  if (error) return jsonError("Unable to load designs.", 500);
  const result = libraryPage((data ?? []).map(toDesignSummary), page.limit, "designs");
  return NextResponse.json({ designs: result.items, nextCursor: result.nextCursor }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const user = await getCanvasUser(request);
  if (!user) return jsonError("Unauthorized", 401);
  const access = await requireCanvasAccess(user.id);
  if (access.response) return access.response;

  const parsed = designPayloadSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return canvasPayloadError(parsed.error, "Invalid design payload.");

  const { admin, response } = requireCanvasAdmin();
  if (!admin) return response;

  const canvasJson = normalizeCanvasJson(parsed.data.canvas_json);
  if (canvasJson.includes("/api/gallery/images/")) {
    const links = await admin.rpc("canvas_gallery_links_ready");
    if (links.error || links.data !== true) {
      return jsonError("Apply the Canvas Gallery links database migration before linking saved images.", 503);
    }
  }
  const { data: design, error: designError } = await admin
    .from("canvas_designs")
    .insert({
      user_id: user.id,
      name: parsed.data.name ?? "Untitled Design",
      canvas_json: canvasJson,
      width: parsed.data.width ?? 1080,
      height: parsed.data.height ?? 1080,
      thumbnail_url: parsed.data.thumbnail_url ?? null,
      metadata: parsed.data.metadata ?? {},
    })
    .select("id, name, canvas_json, width, height, thumbnail_url, metadata, created_at, updated_at")
    .single();

  if (designError?.message === "canvas-gallery-source-unavailable") {
    return jsonError("This image is no longer available in your Gallery. Refresh your history.", 409);
  }
  if (designError || !design) return jsonError("Unable to create design.", 500);

  const { error: pageError } = await admin.from("canvas_pages").insert({
    user_id: user.id,
    design_id: design.id,
    title: "Page 1",
    canvas_json: canvasJson,
    metadata: parsed.data.metadata ?? {},
    sort_order: 0,
  });

  if (pageError) {
    await admin.from("canvas_designs").delete().eq("id", design.id).eq("user_id", user.id);
    return jsonError("Unable to create design page.", 500);
  }

  return NextResponse.json(mapDesign(design));
}
