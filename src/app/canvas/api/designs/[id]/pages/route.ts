import { getCanvasUser, jsonError, canvasPayloadError, pagePayloadSchema, requireCanvasAccess, requireCanvasAdmin } from "@/lib/canvas/api";
import { mutatePages } from "@/modules/canvas/persistence/page-operations";

interface DesignPagesRouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, { params }: DesignPagesRouteContext) {
  const { id } = await params;
  const user = await getCanvasUser(request);
  if (!user) return jsonError("Unauthorized", 401);
  const access = await requireCanvasAccess(user.id);
  if (access.response) return access.response;
  const parsed = pagePayloadSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return canvasPayloadError(parsed.error, "Invalid page payload.");
  const { admin, response } = requireCanvasAdmin();
  if (!admin) return response;
  return mutatePages(admin, { ownerId: user.id, designId: id, action: "create", payload: parsed.data });
}
