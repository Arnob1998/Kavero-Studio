import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { brand } from "@/lib/brand";
import { getAuthModeConfig } from "@/lib/auth/config";
import { getSafeAuthRedirectPath } from "@/lib/auth/redirect";
import { createClient } from "@/lib/supabase/server";
import { AuthShell } from "../auth-shell";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: `Sign in | ${brand.name}`,
  description: `Sign in to ${brand.name}.`,
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const safeNext = getSafeAuthRedirectPath(next);
  const authConfig = getAuthModeConfig();
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();

  if (data?.claims) {
    redirect(safeNext);
  }

  return (
    <AuthShell>
      <LoginForm next={safeNext} authConfig={authConfig} />
    </AuthShell>
  );
}
