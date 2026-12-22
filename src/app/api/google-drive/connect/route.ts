import { NextResponse } from "next/server";
import { getGoogleDriveAuthorizationUrl } from "@/lib/google-drive";
import { getConfiguredSiteOrigin, getRequestSiteOrigin } from "@/lib/auth/origin";
import { createClient } from "@/lib/supabase/server";
import { createStorageConnectionState, storageStateCookieName, storageStateLifetimeSeconds } from "@/lib/storage-connection-state";
import { storageResultUrl, storageReturnPath, storageSettingsUrl } from "@/modules/storage/connection";

async function connect(request: Request, json: boolean) {
  const next = storageReturnPath(new URL(request.url).searchParams.get("next"));
  const origin = getRequestSiteOrigin(request);
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  if (json) {
    const expectedOrigin = process.env.NODE_ENV === "development" ? new URL(request.url).origin : getConfiguredSiteOrigin() ?? new URL(request.url).origin;
    if (request.headers.get("origin") !== expectedOrigin) return NextResponse.json({ error: "Start this connection from Kavero.", details: { code: "STORAGE_ORIGIN_REQUIRED" } }, { status: 403, headers });
  }
  try {
    const supabase = await createClient(), { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return json ? NextResponse.json({ error: "Sign in to connect storage." }, { status: 401, headers })
      : NextResponse.redirect(`${origin}/auth/login?${new URLSearchParams({ next: storageSettingsUrl(next) })}`, { headers });
    const state = createStorageConnectionState(user.id, next), authorizationUrl = getGoogleDriveAuthorizationUrl(state.nonce, request.url);
    const response = json ? NextResponse.json({ authorizationUrl }, { headers }) : NextResponse.redirect(authorizationUrl, { headers });
    response.cookies.set(storageStateCookieName(), state.cookie, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: storageStateLifetimeSeconds });
    return response;
  } catch {
    return json ? NextResponse.json({ error: "We couldn’t start your storage connection." }, { status: 503, headers })
      : NextResponse.redirect(`${origin}${storageResultUrl("error", next)}`, { headers });
  }
}
export async function GET(request: Request) { return connect(request, false); }
export async function POST(request: Request) { return connect(request, true); }
