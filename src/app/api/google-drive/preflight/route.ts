import { GoogleDriveApiError, googleDriveFailure, isGoogleDriveReconnectError } from "@/lib/google-drive-errors";
import { NextResponse } from "next/server";
import { getGoogleDriveAccessTokenForUser } from "@/lib/google-drive";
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

  const [{ count }, { data: connection, error: connectionError }] = await Promise.all([
    supabase
      .from("generation_runs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
    supabase
      .from("user_drive_connections")
      .select("status, folder_status")
      .eq("user_id", user.id)
      .eq("provider", "google-drive")
      .maybeSingle(),
  ]);

  if (connectionError) return NextResponse.json({ error: "Storage check unavailable" }, { status: 503 });
  const used = count ?? 0;
  if (!connection || connection.status === "revoked") {
    return NextResponse.json({
      canSave: false,
      connected: false,
      reconnectRequired: false,
      usage: { used },
      warning:
        "Google Drive is not connected. This generation will not be saved to Gallery, so download any images you want to keep.",
    });
  }

  if (connection.status === "reconnect_required") {
    return NextResponse.json({
      canSave: false,
      connected: true,
      reconnectRequired: true,
      usage: { used },
      warning:
        "Google Drive needs to be reconnected. This generation will not be saved to Gallery unless Drive is reconnected first.",
    });
  }

  try {
    const token = await getGoogleDriveAccessTokenForUser(user.id);
    if (!token) throw new GoogleDriveApiError("Missing Drive token", 401);
  } catch (error) {
    const reconnectRequired = isGoogleDriveReconnectError(error);
    return NextResponse.json({
      canSave: false,
      connected: true,
      reconnectRequired,
      usage: { used },
      warning: reconnectRequired
        ? "Google Drive needs to be reconnected. This generation will not be saved to Gallery unless Drive is reconnected first."
        : `${googleDriveFailure(error, "Unable to refresh Google Drive access. Try again shortly.").message} Download any unsaved images you want to keep.`,
    });
  }

  return NextResponse.json({
    canSave: true,
    connected: true,
    reconnectRequired: false,
    usage: { used },
    warning: null,
  });
}
