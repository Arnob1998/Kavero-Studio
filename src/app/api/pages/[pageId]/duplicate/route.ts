import { getCanvasUser, jsonError, canvasPayloadError, pagePayloadSchema, requireCanvasAccess, requireCanvasAdmin } from "@/lib/canvas/api";
import { mutatePages } from "@/modules/canvas/persistence/page-operations";

interface DuplicatePageRouteContext {
  params: Promise<{ pageId: string }>;
}

export async function POST(request: Request, { params }: DuplicatePageRouteContext) {
  const user = await getCanvasUser(request);
  if (!user) return jsonError("Unauthorized", 401);
  const access = await requireCanvasAccess(user.id);
  if (access.response) return access.response;
  const parsed = pagePayloadSchema.pick({ canvas_json: true }).safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return canvasPayloadError(parsed.error, "Invalid duplicate payload.");
  const { admin, response } = requireCanvasAdmin();
  if (!admin) return response;
  const { pageId } = await params;
  const { data: original, error } = await admin.from("canvas_pages")
    .select("design_id").eq("id", pageId).eq("user_id", user.id).maybeSingle();
  if (error) return jsonError("Unable to load page.", 500);
  if (!original) return jsonError("Not found", 404);
  return mutatePages(admin, {
    ownerId: user.id, designId: original.design_id, pageId, action: "duplicate", payload: parsed.data,
  });
}
