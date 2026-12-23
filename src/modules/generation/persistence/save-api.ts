import { settleQueuedSave } from "../services/generation-queue";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { attemptGeneratedSave, loadSaveOutput } from "./save-service";
import { saveSummary } from "./save-contract";

const reply = (error: string, status: number) => Response.json({ error }, { status });
export async function generationSaveRequest(request: Request, imageId: string, write: boolean) {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return reply("Sign in to access this save.", 401);
  if (!z.string().uuid().safeParse(imageId).success) return reply("Save not found.", 404);
  try {
    const admin = createAdminClient();
    const output = await loadSaveOutput(admin, user.id, imageId);
    if (!output) return reply("Save not found.", 404);
    if (write && (output.state === "saved" || output.state === "deleted")) await settleQueuedSave(admin, user.id, output.batch_id);
    if (!write || output.state === "saved" || output.state === "deleted") return Response.json({ save: saveSummary(output) }, { status: output.state === "deleted" ? 410 : 200 });
    const max = Math.ceil(Number(output.size_bytes) / 3) * 4 + 256;
    const reader = request.body?.getReader();
    if (!reader) return reply("The original image bytes are required.", 400);
    const chunks: Uint8Array[] = []; let size = 0, interrupted = false;
    const stop = () => { interrupted = true; void reader.cancel().catch(() => {}); };
    const timeout = setTimeout(stop, 30_000);
    request.signal.addEventListener("abort", stop, { once: true });
    if (request.signal.aborted) stop();
    try {
      while (true) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.byteLength;
        if (size > max) { await reader.cancel(); return reply("The image does not match this save.", 413); } chunks.push(chunk.value); }
    } finally { clearTimeout(timeout); request.signal.removeEventListener("abort", stop); reader.releaseLock(); }
    if (interrupted) return reply("The image upload was interrupted. Retry saving when ready.", 408);
    let payload: unknown;
    try { payload = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return reply("Invalid image payload.", 400); }
    const parsed = z.object({ dataUrl: z.string() }).strict().safeParse(payload);
    const prefix = `data:${output.mime_type};base64,`;
    if (!parsed.success || !parsed.data.dataUrl.startsWith(prefix)) return reply("The image does not match this save.", 409);
    const data = parsed.data.dataUrl.slice(prefix.length);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 !== 0) return reply("Invalid image bytes.", 400);
    const result = await attemptGeneratedSave(admin, user.id, imageId, Buffer.from(data, "base64"));
    if (result.save?.state === "saved" || result.save?.state === "deleted") await settleQueuedSave(admin, user.id, output.batch_id);
    return Response.json({ save: result.save, error: result.error }, { status: result.status });
  } catch { return reply("Save status is unavailable. Your image can still be downloaded. Try again shortly.", 503); }
}
