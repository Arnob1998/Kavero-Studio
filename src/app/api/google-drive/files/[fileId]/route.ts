import { getGoogleDriveAccountId } from "@/lib/google-drive-account";
import { fetchGoogleDrive, googleDriveResponseError, googleDriveFailure, isGoogleDriveReconnectError as needsDriveReconnect } from "@/lib/google-drive-errors";
import { NextResponse } from "next/server";
import { getGoogleDriveAccessTokenForUser, markGoogleDriveReconnectRequired } from "@/lib/google-drive";
import { createClient } from "@/lib/supabase/server";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ fileId: string }> },
) {
  const { fileId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: record, error: recordError } = await supabase
    .from("generated_images")
    .select("id, drive_file_id, mime_type, drive_status, storage_ref")
    .eq("user_id", user.id)
    .eq("drive_file_id", fileId)
    .maybeSingle();

  if (recordError) {
    console.error("Unable to verify Drive file ownership", recordError);
    return NextResponse.json({ error: "Unable to load image." }, { status: 500 });
  }

  if (!record) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let accessToken: string | null = null;
  try {
    accessToken = await getGoogleDriveAccessTokenForUser(user.id);
  } catch (error) {
    const failure = googleDriveFailure(error, "Unable to refresh Google Drive access. Try again shortly.");
    return NextResponse.json({ error: failure.message }, { status: failure.status });
  }

  if (!accessToken) {
    return NextResponse.json({ error: "Google Drive is not connected." }, { status: 409 });
  }

  const stored = record.storage_ref as { metadata?: { driveAccountId?: unknown } } | null;
  if (typeof stored?.metadata?.driveAccountId === "string") {
    try {
      if (await getGoogleDriveAccountId(accessToken) !== stored.metadata.driveAccountId) return NextResponse.json({ error: "Connect the Google account that originally saved this image." }, { status: 409 });
    } catch { return NextResponse.json({ error: "Unable to verify the connected Google account." }, { status: 503 }); }
  }
  let driveResponse: Response;
  try {
    driveResponse = await fetchGoogleDrive(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
  } catch (error) {
    const failure = googleDriveFailure(error, "Unable to load Google Drive content. Try again shortly.");
    return NextResponse.json({ error: failure.message }, { status: failure.status });
  }

  if (!driveResponse.ok || !driveResponse.body) {
    if (driveResponse.status === 404) {
      await supabase
        .from("generated_images")
        .update({ drive_status: "missing" })
        .eq("id", record.id)
        .eq("user_id", user.id);

      return NextResponse.json({ error: "Image is missing in Google Drive." }, { status: 404 });
    }

    const driveError = await googleDriveResponseError(driveResponse, "Unable to stream Drive image.");
    if (needsDriveReconnect(driveError)) await markGoogleDriveReconnectRequired(user.id);
    const failure = googleDriveFailure(driveError, "Unable to stream Drive image.");
    return NextResponse.json({ error: failure.message }, { status: failure.status });
  }

  return new Response(driveResponse.body, {
    status: 200,
    headers: {
      "Content-Type": record.mime_type || driveResponse.headers.get("Content-Type") || "image/png",
      "Cache-Control": "private, max-age=300",
    },
  });
}
