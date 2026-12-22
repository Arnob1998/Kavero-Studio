import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [connectionResult, countResult] = await Promise.all([
    supabase
      .from("user_drive_connections")
      .select("google_email, folder_id, folder_name, scope, status, folder_status, connected_at, updated_at")
      .eq("user_id", user.id)
      .eq("provider", "google-drive")
      .maybeSingle(),
    supabase
      .from("generation_runs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
  ]);
  if (connectionResult.error || countResult.error) return NextResponse.json({ error: "We couldn’t check your storage connection." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  const { data: connection } = connectionResult, { count } = countResult;
  return NextResponse.json({
    connected: connection?.status === "active",
    reconnectRequired: connection?.status === "reconnect_required",
    usage: {
      used: count ?? 0,
    },
    connection: connection
      ? {
          googleEmail: connection.google_email,
          folderId: connection.folder_id,
          folderName: connection.folder_name,
          scope: connection.scope,
          status: connection.status,
          folderStatus: connection.folder_status,
          connectedAt: connection.connected_at,
          updatedAt: connection.updated_at,
        }
      : null,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
