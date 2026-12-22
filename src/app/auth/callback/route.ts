import { NextResponse } from "next/server";
import { getRequestSiteOrigin } from "@/lib/auth/origin";
import { getSafeAuthRedirectPath } from "@/lib/auth/redirect";
import { createClient } from "@/lib/supabase/server";
import { authErrorDestination, authFailure, authFlow } from "@/lib/auth/feedback";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = getRequestSiteOrigin(request);
  const redirectTo = (path: string) => NextResponse.redirect(`${origin}${path}`, {
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const tokenType = searchParams.get("type");
  const next = getSafeAuthRedirectPath(searchParams.get("next"));
  // A recovery token's verified type determines the destination, even if flow is missing or stale.
  const flow = tokenHash ? authFlow(tokenType) : authFlow(searchParams.get("flow") ?? tokenType);
  const urlError = searchParams.get("error_code") ?? searchParams.get("error");
  if (urlError) return redirectTo(authErrorDestination(authFailure(urlError), flow, next));

  if (tokenHash && tokenType !== "signup" && tokenType !== "email" && tokenType !== "recovery") {
    return redirectTo(authErrorDestination("failed", flow, next));
  }

  if (code || tokenHash) {
    try {
      const supabase = await createClient();
      const { error } = tokenHash && (tokenType === "signup" || tokenType === "email" || tokenType === "recovery")
        ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type: tokenType })
        : await supabase.auth.exchangeCodeForSession(code!);

      if (!error) {
        const destination = flow === "recovery" ? "/auth/reset-password?" + new URLSearchParams({ next }) : next;
        return redirectTo(destination);
      }
      return redirectTo(authErrorDestination(authFailure(error.code), flow, next));
    } catch {
      return redirectTo(authErrorDestination("failed", flow, next));
    }
  }

  return redirectTo(authErrorDestination("failed", flow, next));
}
