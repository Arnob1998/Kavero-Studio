import { type NextRequest, NextResponse } from "next/server";
import {
  createGoogleDriveFolder,
  exchangeGoogleDriveCode,
  getGoogleUserEmail,
  googleDriveFolderName,
  googleDriveScope,
} from "@/lib/google-drive";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getRequestSiteOrigin } from "@/lib/auth/origin";
import { readStorageConnectionState, storageStateCookieName, StorageConnectionStateError } from "@/lib/storage-connection-state";
import { storageResultUrl, type StorageResultReason } from "@/modules/storage/connection";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  let next = "/settings/storage";
  try {
    const connectionState = readStorageConnectionState(request.cookies.get(storageStateCookieName())?.value, state);
    next = connectionState.next;
    const supabase = await createClient(), { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return redirectWithStatus(request, "sign-in", next);
    if (user.id !== connectionState.owner) return redirectWithStatus(request, "account-changed", next);
    if (url.searchParams.get("error") === "access_denied") return redirectWithStatus(request, "cancelled", next);
    if (!code || url.searchParams.has("error")) return redirectWithStatus(request, "error", next);
    const token = await exchangeGoogleDriveCode(code, request.url);
    if (!token.refresh_token) {
      throw new Error("Google did not return offline Drive access. Try connecting again.");
    }

    const [folder, googleEmail] = await Promise.all([
      createGoogleDriveFolder(token.access_token!),
      getGoogleUserEmail(token.access_token!).catch(() => null),
    ]);

    const admin = createAdminClient();
    const { error: upsertError } = await admin.rpc("upsert_google_drive_connection", {
      p_user_id: user.id,
      p_refresh_token: token.refresh_token,
      p_google_email: googleEmail,
      p_folder_id: folder.id,
      p_folder_name: googleDriveFolderName,
      p_scope: token.scope || googleDriveScope,
    });

    if (upsertError) {
      console.error("Unable to save Google Drive connection");
      throw new Error("Unable to save Google Drive connection.");
    }

    return redirectWithStatus(request, "connected", next);
  } catch (error) {
    if (error instanceof StorageConnectionStateError) return redirectWithStatus(request, error.reason, error.next);
    console.error("Google Drive callback failed");
    return redirectWithStatus(request, "error", next);
  }
}

function redirectWithStatus(request: Request, status: "connected" | StorageResultReason, next = "/settings/storage") {
  const origin = getRequestSiteOrigin(request);
  const destination = status === "connected" ? new URL(next, origin) : new URL(storageResultUrl(status, next), origin);
  if (status === "connected") destination.searchParams.set("storage", "connected");
  const response = NextResponse.redirect(destination, { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  response.cookies.set(storageStateCookieName(), "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
  response.cookies.delete("kavero_google_drive_state");
  return response;
}
