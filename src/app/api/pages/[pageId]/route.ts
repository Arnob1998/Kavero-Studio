import { NextResponse } from "next/server";
import {
  getCanvasUser,
  jsonError, canvasPayloadError,
  mapPage,
  pagePayloadSchema,
  requireCanvasAccess,
  requireCanvasAdmin,
} from "@/lib/canvas/api";

import { mutatePages } from "@/modules/canvas/persistence/page-operations";

interface PageRouteContext {
  params: Promise<{ pageId: string }>;
}

export async function PUT(request: Request, { params }: PageRouteContext) {
  const user = await getCanvasUser(request);
  if (!user) return jsonError("Unauthorized", 401);
  const access = await requireCanvasAccess(user.id);
  if (access.response) return access.response;

  const parsed = pagePayloadSchema.omit({ after_sort_order: true }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return canvasPayloadError(parsed.error, "Invalid page payload.");
  if (!parsed.data.expected_updated_at) return jsonError("Reload this design before saving. A page version is required.", 428);

  const { admin, response } = requireCanvasAdmin();
  if (!admin) return response;

  const { pageId } = await params;
  const updatePayload: Record<string, unknown> = {};
  if (parsed.data.title !== undefined) updatePayload.title = parsed.data.title;
  if (parsed.data.canvas_json !== undefined) updatePayload.canvas_json = parsed.data.canvas_json;
  if (parsed.data.metadata !== undefined) updatePayload.metadata = parsed.data.metadata;

  const update = admin
    .from("canvas_pages")
    .update(updatePayload)
    .eq("id", pageId)
    .eq("user_id", user.id)
    .eq("updated_at", parsed.data.expected_updated_at);
  const { data, error } = parsed.data.return_receipt
    ? await update.select("id, updated_at").maybeSingle()
    : await update.select("id, design_id, title, canvas_json, sort_order, metadata, created_at, updated_at").maybeSingle();

  if (error) return jsonError("Unable to update page.", 500);
  if (!data) return jsonError("This page changed or was deleted elsewhere. Download your recovery copy before loading the server version.", 409);
  if (parsed.data.return_receipt) return NextResponse.json({ id: data.id, updated_at: data.updated_at });
  return NextResponse.json(mapPage(data));
}

export async function DELETE(request: Request, { params }: PageRouteContext) {
  void request;
  const user = await getCanvasUser(request);
  if (!user) return jsonError("Unauthorized", 401);
  const access = await requireCanvasAccess(user.id);
  if (access.response) return access.response;

  const { admin, response } = requireCanvasAdmin();
  if (!admin) return response;

  const { pageId } = await params;
  const { data: page, error: pageError } = await admin
    .from("canvas_pages")
    .select("id, design_id")
    .eq("id", pageId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (pageError) return jsonError("Unable to check page.", 500);
  if (!page) return NextResponse.json({ ok: true });

  return mutatePages(admin, { ownerId: user.id, designId: page.design_id, pageId, action: "delete" });
}
