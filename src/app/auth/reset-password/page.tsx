import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthModeConfig } from "@/lib/auth/config";
import { authErrorDestination } from "@/lib/auth/feedback";
import { getSafeAuthRedirectPath } from "@/lib/auth/redirect";
import { createClient } from "@/lib/supabase/server";
import { AuthShell } from "../auth-shell";
import { LoginForm } from "../login/login-form";

export const metadata: Metadata = { title: "Reset password | Kavero" };
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = getSafeAuthRedirectPath((await searchParams).next);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect(authErrorDestination("expired", "recovery", next));
  return <AuthShell><LoginForm next={next} authConfig={getAuthModeConfig()} initialScreen="reset-password" flow="recovery" /></AuthShell>;
}
