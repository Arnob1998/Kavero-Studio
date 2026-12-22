import { generationSaveRequest } from "@/modules/generation/persistence/save-api";
export const runtime = "nodejs";
type Context = { params: Promise<{ imageId: string }> };
export async function GET(request: Request, context: Context) { return generationSaveRequest(request, (await context.params).imageId, false); }
export async function POST(request: Request, context: Context) { return generationSaveRequest(request, (await context.params).imageId, true); }
