import { getSafeAuthRedirectPath } from "./redirect";

export type AuthFlow = "signup" | "oauth" | "recovery";
export type AuthFailure = "expired" | "cancelled" | "browser" | "failed";
export function authFlow(value: string | null | undefined): AuthFlow {
  return value === "oauth" || value === "recovery" ? value : "signup";
}
export function authFailure(code: string | undefined | null): AuthFailure {
  if (code === "bad_code_verifier") return "browser";
  if (["otp_expired", "flow_state_expired", "flow_state_not_found", "invalid_grant"].includes(code ?? "")) return "expired";
  if (code === "access_denied") return "cancelled";
  return "failed";
}
export function authErrorDestination(reason: AuthFailure, flow: AuthFlow, next: string) {
  return "/auth/auth-code-error?" + new URLSearchParams({ reason, flow, next: getSafeAuthRedirectPath(next) });
}
export function legacyAuthDestination(params: URLSearchParams): string | null {
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const flow = authFlow(params.get("flow") ?? params.get("type"));
  const next = getSafeAuthRedirectPath(params.get("next"));
  if (tokenHash) return "/auth/callback?" + new URLSearchParams({ token_hash: tokenHash, type: params.get("type") ?? "", next });
  if (code) return "/auth/callback?" + new URLSearchParams({ code, flow, next });
  if (params.has("error") || params.has("error_code")) return authErrorDestination(authFailure(params.get("error_code") ?? params.get("error")), flow, next);
  return null;
}
export function authFeedback(error: { code?: string; message?: string; status?: number }, action: string) {
  const code = error.code;
  const message = error.message?.toLowerCase() ?? "";
  if (code === "email_not_confirmed" || message.includes("email not confirmed")) return "Confirm your email before signing in.";
  if (code === "invalid_credentials") return "Your email or password is incorrect. Check them and try again.";
  if (code === "weak_password") return "Choose a stronger password and try again.";
  if (code === "email_address_invalid") return "Enter a valid email address.";
  if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit" || error.status === 429) return "Too many attempts. Please wait a moment before trying again.";
  if (code === "user_already_exists" || message.includes("already registered")) return "Try signing in, or reset your password if you already have an account.";
  if (code === "signup_disabled" || message.includes("signups not allowed")) return "Account registration is unavailable right now. Please try again later.";
  if (message.includes("email logins are disabled") || message.includes("unsupported provider")) return "This sign-in method is unavailable right now. Please try again later.";
  if (action === "google") return "Google sign-in could not start. Please try again.";
  if (action === "sign-in") return "We couldn’t sign you in. Please check your connection and try again.";
  if (action === "sign-up") return "We couldn’t finish signing you up. Please try again.";
  if (action === "update") return "Your password couldn’t be updated. Please try again.";
  return "The email request couldn’t be completed. Please try again.";
}
