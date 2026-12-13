import { createClient } from "@/lib/supabase/server";
export async function GET() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  return Response.json({ ownerId: error ? null : user?.id ?? null }, { headers: { "Cache-Control": "private, no-store" } });
}
