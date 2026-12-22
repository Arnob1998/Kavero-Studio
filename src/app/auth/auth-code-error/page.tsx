import type { Metadata } from "next";
import { getAuthModeConfig } from "@/lib/auth/config";
import { authFlow, type AuthFailure } from "@/lib/auth/feedback";
import { getSafeAuthRedirectPath } from "@/lib/auth/redirect";
import { AuthShell } from "../auth-shell";
import { LoginForm } from "../login/login-form";

export const metadata: Metadata = { title: "Continue signing in | Kavero" };
export default async function AuthCodeErrorPage({ searchParams }: {
  searchParams: Promise<{ reason?: string; flow?: string; next?: string }>;
}) {
  const params = await searchParams;
  const failure: AuthFailure = params.reason === "expired" || params.reason === "cancelled" || params.reason === "browser" ? params.reason : "failed";
  const flow = authFlow(params.flow);
  return <AuthShell><LoginForm next={getSafeAuthRedirectPath(params.next)} authConfig={getAuthModeConfig()}
    initialScreen={(failure === "expired" || failure === "browser") && flow !== "oauth" ? "expired-link" : "auth-error"} flow={flow} failure={failure} /></AuthShell>;
}
