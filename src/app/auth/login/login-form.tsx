"use client";

import { useEffect, useRef, useState } from "react";
import type { AuthModeConfig } from "@/lib/auth/config";
import { getClientSiteOrigin } from "@/lib/auth/origin";
import { getSafeAuthRedirectPath } from "@/lib/auth/redirect";
import { authFeedback, type AuthFailure, type AuthFlow } from "@/lib/auth/feedback";
import { createClient } from "@/lib/supabase/client";
import { AuthView, type AuthNotice, type AuthScreen } from "../auth-view";

export function LoginForm({ next, authConfig, initialScreen = "sign-in", flow = "signup", failure = "failed" }: {
  next: string; authConfig: AuthModeConfig; initialScreen?: AuthScreen; flow?: AuthFlow; failure?: AuthFailure;
}) {
  const safeNext = getSafeAuthRedirectPath(next);
  const [screen, setScreen] = useState<AuthScreen>(initialScreen);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<AuthNotice>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [clock, setClock] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - clock) / 1000));

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [screen]);
  useEffect(() => {
    if (!cooldownUntil) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);
  useEffect(() => {
    const restore = () => setPending(null);
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);
  useEffect(() => {
    if (screen !== "check-email" && screen !== "reset-email") return;
    const client = createClient();
    let active = true;
    const resumeSession = async () => {
      try {
        const { data } = await client.auth.getSession();
        if (active && data.session) window.location.assign(safeNext);
      } catch { /* The user can retry signing in if session refresh is unavailable. */ }
    };
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (active && session) window.location.assign(safeNext);
    });
    window.addEventListener("focus", resumeSession);
    return () => { active = false; subscription.unsubscribe(); window.removeEventListener("focus", resumeSession); };
  }, [screen, safeNext]);

  function changeScreen(value: AuthScreen) {
    setNotice(null); setScreen(value); setPassword(""); setConfirmPassword(""); setShowPassword(false);
  }
  function startCooldown() {
    const now = Date.now(); setClock(now); setCooldownUntil(now + 60_000);
  }
  function fail(error: { code?: string; message?: string; status?: number }, action: string) {
    setNotice({ kind: "error", title: action === "sign-in" ? "Check your sign-in details" : action === "google" ? "Google sign-in couldn’t start" : "Please try again", text: authFeedback(error, action) });
  }
  const callback = (value: AuthFlow) => `${getClientSiteOrigin()}/auth/callback?${new URLSearchParams({ next: safeNext, flow: value })}`;

  async function google() {
    if (pending) return;
    setPending("google"); setNotice(null);
    try {
      const { error } = await createClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback("oauth") } });
      if (error) { fail(error, "google"); setPending(null); }
    } catch { fail({}, "google"); setPending(null); }
  }
  async function sendEmail(resend: boolean) {
    if (!email.trim()) { fail({ code: "email_address_invalid" }, "email"); return; }
    if ((resend || screen === "expired-link") && cooldown > 0 || pending) return;
    setPending(resend ? "resend" : "email"); setNotice(null);
    const recovery = screen === "forgot-password" || screen === "reset-email" || screen === "expired-link" && flow === "recovery";
    try {
      const client = createClient();
      const result = recovery
        ? await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: callback("recovery") })
        : await client.auth.resend({ type: "signup", email: email.trim(), options: { emailRedirectTo: callback("signup") } });
      if (!mounted.current) return;
      if (result.error) {
        fail(result.error, "email");
        if (result.error.status === 429 || result.error.code === "over_email_send_rate_limit") startCooldown();
        return;
      }
      setScreen(recovery ? "reset-email" : "check-email"); startCooldown();
      if (resend) setNotice({ kind: "information", title: "Check your inbox", text: "Use the most recent email to continue." });
    } catch { fail({}, "email"); }
    finally { if (mounted.current) setPending(null); }
  }
  async function submit() {
    if (pending) return;
    if (screen === "forgot-password" || screen === "expired-link") { await sendEmail(false); return; }
    if (!password || screen !== "reset-password" && !email.trim()) {
      setNotice({ kind: "error", title: "Complete the form", text: screen === "reset-password" ? "Enter your new password." : "Enter your email and password." }); return;
    }
    if (screen === "reset-password" && password !== confirmPassword) {
      setNotice({ kind: "error", title: "Passwords don’t match", text: "Enter the same new password in both fields." }); return;
    }
    const action = screen === "sign-up" ? "sign-up" : screen === "reset-password" ? "update" : "sign-in";
    setPending(action); setNotice(null);
    try {
      const client = createClient();
      if (action === "update") {
        const { error } = await client.auth.updateUser({ password });
        if (!mounted.current) return;
        if (error) { fail(error, action); return; }
        changeScreen("password-updated"); return;
      }
      if (action === "sign-up") {
        const { data, error } = await client.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: callback("signup") } });
        if (!mounted.current) return;
        if (error) { fail(error, action); return; }
        if (data.session) { window.location.assign(safeNext); return; }
        changeScreen("check-email"); startCooldown(); return;
      }
      const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (!mounted.current) return;
      if (error) {
        if (error.code === "email_not_confirmed") {
          changeScreen("check-email"); setNotice({ kind: "information", title: "Confirm your email", text: "Open your confirmation email before signing in. You can request another email below." });
        } else fail(error, action);
        return;
      }
      window.location.assign(safeNext);
    } catch { fail({}, action); }
    finally { if (mounted.current) setPending(null); }
  }
  return <AuthView screen={screen} authConfig={authConfig} email={email} password={password} confirmPassword={confirmPassword}
    showPassword={showPassword} pending={pending} cooldown={cooldown} notice={notice} flow={flow} failure={failure} headingRef={heading}
    onEmail={value => { setEmail(value); setNotice(null); }} onPassword={value => { setPassword(value); setNotice(null); }}
    onConfirmPassword={value => { setConfirmPassword(value); setNotice(null); }} onTogglePassword={() => setShowPassword(value => !value)}
    onSubmit={() => void submit()} onGoogle={() => void google()} onSwitch={() => changeScreen(screen === "sign-up" ? "sign-in" : "sign-up")}
    onForgot={() => changeScreen("forgot-password")} onResend={() => void sendEmail(true)} onBack={() => changeScreen("sign-in")}
    onChangeEmail={() => changeScreen(screen === "reset-email" ? "forgot-password" : "sign-up")}
    onContinue={() => window.location.assign(safeNext)} />;
}
