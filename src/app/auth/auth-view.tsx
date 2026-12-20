"use client";

import type { ComponentProps, Ref } from "react";
import { Form } from "react-aria-components";
import { RiArrowLeftLine, RiArrowRightLine, RiCheckboxCircleLine, RiEyeLine, RiEyeOffLine, RiLoader4Line, RiMailLine, RiTimeLine } from "@remixicon/react";
import { AuthCard } from "@/components/application/auth/auth-card";
import { Button } from "@/components/base/buttons/button";
import { LinkButton } from "@/components/base/buttons/link-button";
import { Input } from "@/components/base/input/input";
import { SocialButton } from "@/components/base/social-button/social-button";
import { Notification } from "@/components/base/notification/notification";
import type { AuthModeConfig } from "@/lib/auth/config";
import type { AuthFailure, AuthFlow } from "@/lib/auth/feedback";
import { cx } from "@/utils/cx";

export type AuthScreen = "sign-in" | "sign-up" | "check-email" | "forgot-password" | "reset-email" | "reset-password" | "password-updated" | "expired-link" | "auth-error";
export type AuthNotice = { kind: "error" | "success" | "information"; title: string; text: string } | null;
export function AuthSpinner(props: ComponentProps<typeof RiLoader4Line>) {
  return <RiLoader4Line {...props} className={cx(props.className, "animate-spin")} />;
}
const buttonClass = "h-12 w-full rounded-xl text-headline-medium";
const fieldClass = "h-12 rounded-xl border border-border-button-default px-3 focus-within:ring-2 focus-within:ring-border-focus-ring";

export interface AuthViewProps {
  screen: AuthScreen; authConfig: AuthModeConfig; email: string; password: string; confirmPassword: string;
  showPassword: boolean; pending: string | null; cooldown: number; notice: AuthNotice;
  flow?: AuthFlow; failure?: AuthFailure; headingRef?: Ref<HTMLHeadingElement>;
  onEmail: (value: string) => void; onPassword: (value: string) => void; onConfirmPassword: (value: string) => void;
  onTogglePassword: () => void; onSubmit: () => void; onGoogle: () => void;
  onSwitch: () => void; onForgot: () => void; onResend: () => void; onBack: () => void;
  onChangeEmail: () => void; onContinue: () => void;
}

export function AuthView(props: AuthViewProps) {
  const { screen, authConfig, email, password, confirmPassword, showPassword, pending, cooldown, notice, flow = "signup", failure = "failed" } = props;
  const disabled = pending !== null;
  const emailProps = { value: email, onChange: props.onEmail, inputDir: "ltr" as const, isDisabled: disabled,
    placeholder: "you@example.com", inputClassName: "text-headline-regular", fieldClassName: fieldClass, hint: undefined };
  const passwordProps = { value: password, onChange: props.onPassword, isDisabled: disabled,
    type: showPassword ? "text" as const : "password" as const, placeholder: screen === "sign-up" ? "Choose a password" : "Enter your password",
    inputClassName: "text-headline-regular", fieldClassName: fieldClass,
    trailingAddon: <Button type="button" variant="ghost" size="small" iconOnly leadingIcon={showPassword ? RiEyeOffLine : RiEyeLine}
      className="bg-background-primary-default text-foreground-icon-secondary hover:bg-background-primary-hover active:bg-background-primary-active"
      aria-label={showPassword ? "Hide password" : "Show password"} onClick={props.onTogglePassword} disabled={disabled} /> };
  const feedback = notice ? <Notification status={notice.kind} title={notice.title} description={notice.text} dismissible={false} className="pe-4 shadow-none" /> : null;
  const title = screen === "sign-up" ? "Create your account" : screen === "check-email" || screen === "reset-email" ? "Check your email"
    : screen === "forgot-password" ? "Reset your password" : screen === "reset-password" ? "Choose a new password"
    : screen === "password-updated" ? "Password updated" : screen === "expired-link" ? failure === "browser" ? "Try a fresh email link" : "This link is no longer valid"
    : screen === "auth-error" ? failure === "expired" ? "Your sign-in attempt expired" : failure === "cancelled" ? "Sign-in wasn’t completed" : "We couldn’t finish signing you in"
    : authConfig.passwordEnabled ? "Welcome back" : "Welcome to Kavero";
  const description = screen === "sign-up" ? "Create a workspace for your ideas." : screen === "sign-in" ? "Sign in to your creative workspace."
    : screen === "forgot-password" ? "Enter your email and we’ll help you get back in."
    : screen === "reset-password" ? "Choose a strong password you haven’t used before."
    : screen === "password-updated" ? "Your new password is ready. Continue to your workspace."
    : screen === "expired-link" ? failure === "browser" ? "We couldn’t verify this link in this browser. Request a fresh email here to continue." : "It may have expired or already been used. You can request another email."
    : screen === "auth-error" ? failure === "expired" && flow === "oauth" ? "Start Google sign-in again to continue." : failure === "browser" ? "Open the email link in the browser you started with, or sign in with your password." : "You can try again when you’re ready." : "One last step before you continue.";
  const custom = screen !== "sign-in" && screen !== "sign-up" || !authConfig.passwordEnabled;
  const primaryLabel = pending === "sign-up" ? "Creating your account…" : pending === "sign-in" ? "Signing in…" : screen === "sign-up" ? "Create account" : "Sign in";
  const icon = screen === "check-email" || screen === "reset-email" ? RiMailLine : screen === "expired-link" ? RiTimeLine : screen === "password-updated" ? RiCheckboxCircleLine : null;
  return <AuthCard mode={screen === "sign-up" ? "signup" : "signin"}
    title={title} description={description} headingRef={props.headingRef} headingClassName="text-title-1-semibold"
    className="max-w-md bg-background-secondary-default shadow-none"
    statusIcon={icon ?? undefined}
    providers={authConfig.googleEnabled ? ["google"] : []} providerPosition="before" providerClassName={buttonClass}
    isDisabled={disabled} showRemember={false} showTerms={false} nameField={false}
    emailProps={emailProps} passwordProps={{ ...passwordProps, autoComplete: screen === "sign-up" ? "new-password" : "current-password" }}
    onSubmit={props.onSubmit} onProvider={props.onGoogle} onSwitch={props.onSwitch} onForgot={props.onForgot}
    submitButton={<Button type="submit" className={buttonClass} disabled={disabled} leadingIcon={disabled ? AuthSpinner : undefined}>{primaryLabel}</Button>}
    status={feedback}
  >{custom ? <div className="flex flex-col gap-6">
    {screen === "sign-in" && !authConfig.passwordEnabled ? <><SocialButton brand="google" appearance="white" fullWidth className={buttonClass} onClick={props.onGoogle} disabled={disabled} />{feedback}</> : null}
    {screen === "check-email" || screen === "reset-email" ? <>
      <div className="flex flex-col gap-3 text-body-regular text-text-secondary">
        <p>{screen === "reset-email" ? "If an account uses this address, you’ll receive a link to reset its password." : "Open the confirmation email for this address to finish signing up."}</p>
        <div className="rounded-xl border border-border-button-default bg-background-primary-default px-4 py-3 text-body-medium text-text-primary"><bdi dir="ltr" className="break-all">{email}</bdi></div>
        <p>Check your inbox and spam folder. You can request another email if you need one.</p>
      </div>
      {feedback}
      <div className="flex flex-col gap-4">
        <Button className={buttonClass} variant="secondary" disabled={disabled || cooldown > 0} onClick={props.onResend} leadingIcon={pending === "resend" ? AuthSpinner : undefined}>
          {pending === "resend" ? "Sending…" : cooldown > 0 ? `Resend in ${cooldown}s` : "Resend email"}
        </Button>
        <p className="text-center text-caption-1-regular text-text-secondary">Use the most recent email when confirming.</p>
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
          <LinkButton variant="secondary" onClick={props.onChangeEmail} disabled={disabled}>Use another email</LinkButton>
          <LinkButton className="text-text-primary" onClick={props.onBack} disabled={disabled}>Back to sign in</LinkButton>
        </div>
      </div>
    </> : null}
    {screen === "forgot-password" || screen === "reset-password" || screen === "expired-link" ? <Form className="flex flex-col gap-5" onSubmit={event => { event.preventDefault(); props.onSubmit(); }}>
      {screen !== "reset-password" ? <Input {...emailProps} name="email" type="email" label="Email" autoComplete="email" isRequired /> : <>
        <Input {...passwordProps} name="password" label="New password" autoComplete="new-password" isRequired />
        <Input value={confirmPassword} onChange={props.onConfirmPassword} type={showPassword ? "text" : "password"} name="confirmPassword" label="Confirm new password" autoComplete="new-password" isRequired isDisabled={disabled} fieldClassName={fieldClass} inputClassName="text-headline-regular" />
      </>}
      {screen === "expired-link" ? <p className="text-body-regular text-text-secondary">{flow === "recovery" ? "Request a fresh password reset link." : "If you already confirmed your email, you can sign in instead."}</p> : null}
      {feedback}
      <Button className={buttonClass} type="submit" disabled={disabled || screen === "expired-link" && cooldown > 0} leadingIcon={disabled ? AuthSpinner : undefined}>
        {disabled ? "Please wait…" : screen === "reset-password" ? "Update password" : screen === "expired-link" ? cooldown > 0 ? `Try again in ${cooldown}s` : "Request a new email" : "Send reset link"}
      </Button>
      <div className="text-center"><LinkButton variant="secondary" leadingIcon={RiArrowLeftLine} onClick={props.onBack} disabled={disabled}>Back to sign in</LinkButton></div>
    </Form> : null}
    {screen === "password-updated" ? <Button className={buttonClass} onClick={props.onContinue} trailingIcon={RiArrowRightLine}>Continue to workspace</Button> : null}
    {screen === "auth-error" ? <>{feedback}{authConfig.googleEnabled && flow === "oauth" ? <SocialButton brand="google" appearance="white" fullWidth className={buttonClass} onClick={props.onGoogle} disabled={disabled} /> : null}
      <Button className={buttonClass} variant="secondary" onClick={props.onBack}>Back to sign in</Button>
    </> : null}
  </div> : undefined}</AuthCard>;
}
