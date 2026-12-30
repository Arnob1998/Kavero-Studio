import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { historyRun, type HistoryRow } from "@/modules/generation/persistence/history";

const cursorSchema = z.object({ time: z.string().datetime({ offset: true }), id: z.string().uuid() });
const headers = { "Cache-Control": "private, no-store" };
const pageSize = 20;

export async function GET(request: Request) {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return Response.json({ error: "Sign in to open history." }, { status: 401, headers });
  if (request.headers.get("X-Kavero-Owner") !== user.id) {
    return Response.json({ error: "Your account changed." }, { status: 409, headers });
  }

  const params = new URL(request.url).searchParams;
  let query = client.from("generation_runs")
    .select("id,prompt,model_id,model_label,created_at,settings,generated_text,reference_images,generated_images!inner(id,variant,mime_type,output_id:storage_metadata->>outputId)")
    .eq("user_id", user.id).eq("generated_images.user_id", user.id)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(pageSize + 1);
  const parent = params.get("parent");
  if (parent !== null) {
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(parent) || params.has("time") || params.has("id")) {
      return Response.json({ error: "Invalid history source." }, { status: 400, headers });
    }
    query = z.string().uuid().safeParse(parent).success
      ? query.or(`id.eq.${parent},settings->>clientRunId.eq.${parent}`)
      : query.eq("settings->>clientRunId", parent);
  } else if (params.has("time") || params.has("id")) {
    const cursor = cursorSchema.safeParse({ time: params.get("time"), id: params.get("id") });
    if (!cursor.success) return Response.json({ error: "Invalid history cursor." }, { status: 400, headers });
    const { time, id } = cursor.data;
    query = query.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`);
  }
  const result = await query.abortSignal(request.signal);
  if (result.error) return Response.json({ error: "History unavailable." }, { status: 503, headers });
  const rows = result.data as unknown as HistoryRow[];
  const last = rows[pageSize - 1];
  return Response.json({
    owner: user.id,
    runs: rows.slice(0, pageSize).map(row => historyRun(row, user.id)),
    next: rows.length > pageSize ? { id: last.id, time: last.created_at } : null,
  }, { headers });
}
