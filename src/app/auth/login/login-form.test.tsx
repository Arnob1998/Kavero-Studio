import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), origin: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/auth/origin", () => ({ getClientSiteOrigin: mocks.origin }));
import { LoginForm } from "./login-form";
import type { AuthModeConfig } from "@/lib/auth/config";
const assign = vi.fn();
const config = (mode: AuthModeConfig["mode"]): AuthModeConfig => ({ mode, googleEnabled: mode !== "password", passwordEnabled: mode !== "google" });
function client() {
  const auth = {
    signInWithOAuth: vi.fn().mockResolvedValue({ error: null }),
    signInWithPassword: vi.fn().mockResolvedValue({ error: null }),
    signUp: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    resend: vi.fn().mockResolvedValue({ error: null }),
    resetPasswordForEmail: vi.fn().mockResolvedValue({ error: null }),
    updateUser: vi.fn().mockResolvedValue({ error: null }),
    getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
  };
  mocks.createClient.mockReturnValue({ auth });
  return auth;
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.origin.mockReturnValue("https://app.example");
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign } });
});
afterEach(() => { vi.useRealTimers(); });
const emailInput = () => screen.getByRole("textbox", { name: /email/i });

it("starts Google sign-in with a safe callback and supports Google-only mode", async () => {
  const user = userEvent.setup(), auth = client();
  render(<LoginForm next="//outside.example" authConfig={config("google")} />);
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Continue with Google" }));
  expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: "google", options: { redirectTo: "https://app.example/auth/callback?next=%2Fdashboard&flow=oauth" } });
});
it("separates sign-in from signup and uses password manager hints", async () => {
  const user = userEvent.setup(); client();
  render(<LoginForm next="/gallery" authConfig={config("google-password")} />);
  expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  expect(screen.getByLabelText(/^Password/)).toHaveAttribute("autocomplete", "current-password");
  await user.click(screen.getByRole("button", { name: "Create an account" }));
  expect(screen.getByRole("heading", { name: "Create your account" })).toBeInTheDocument();
  expect(screen.getByLabelText(/^Password/)).toHaveAttribute("autocomplete", "new-password");
  expect(screen.getByRole("button", { name: "Create account" })).toBeInTheDocument();
});
it("shows a dedicated confirmation state and clears the password after signup", async () => {
  const user = userEvent.setup(), auth = client();
  render(<LoginForm next="/gallery" authConfig={config("password")} />);
  await user.click(screen.getByRole("button", { name: "Create an account" }));
  await user.type(emailInput(), "user@example.com"); await user.type(screen.getByLabelText(/^Password/), "secret-pass");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toHaveFocus();
  expect(screen.getByText("user@example.com")).toHaveAttribute("dir", "ltr");
  expect(screen.queryByLabelText(/^Password/)).not.toBeInTheDocument();
  expect(auth.signUp).toHaveBeenCalledWith({ email: "user@example.com", password: "secret-pass", options: { emailRedirectTo: "https://app.example/auth/callback?next=%2Fgallery&flow=signup" } });
  expect(screen.getByRole("button", { name: /Resend in/ })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Back to sign in" }));
  expect(screen.getByLabelText(/^Password/)).toHaveValue(""); expect(assign).not.toHaveBeenCalled();
});
it("enforces the resend UI cooldown and uses the confirmation callback", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] }); vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
  const user = userEvent.setup(), auth = client();
  render(<LoginForm next="/gallery" authConfig={config("password")} initialScreen="sign-up" />);
  await user.type(emailInput(), "user@example.com"); await user.type(screen.getByLabelText(/^Password/), "secret-pass");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  expect(screen.getByRole("button", { name: "Resend in 60s" })).toBeDisabled();
  act(() => { vi.advanceTimersByTime(60_000); });
  await user.click(screen.getByRole("button", { name: "Resend email" }));
  expect(auth.resend).toHaveBeenCalledWith({ type: "signup", email: "user@example.com", options: { emailRedirectTo: "https://app.example/auth/callback?next=%2Fgallery&flow=signup" } });
  expect(screen.getByRole("status")).toHaveTextContent("Use the most recent email");
});
it("routes unconfirmed users to confirmation without automatically sending more email", async () => {
  const user = userEvent.setup(), auth = client();
  auth.signInWithPassword.mockResolvedValue({ error: { code: "email_not_confirmed" } });
  render(<LoginForm next="/dashboard" authConfig={config("password")} />);
  await user.type(emailInput(), "user@example.com"); await user.type(screen.getByLabelText(/^Password/), "secret-pass");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
  expect(auth.resend).not.toHaveBeenCalled(); expect(screen.getByRole("button", { name: "Resend email" })).toBeEnabled();
});
it("keeps invalid-credential errors actionable and hides backend details", async () => {
  const user = userEvent.setup(), auth = client();
  auth.signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials", message: "private-backend-canary" } });
  render(<LoginForm next="/dashboard" authConfig={config("password")} />);
  await user.type(emailInput(), "user@example.com"); await user.type(screen.getByLabelText(/^Password/), "wrong-pass");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Your email or password is incorrect");
  expect(screen.queryByText(/private-backend-canary/)).not.toBeInTheDocument();
});
it("supports password reset requests without claiming an account exists", async () => {
  const user = userEvent.setup(), auth = client();
  render(<LoginForm next="/canvas" authConfig={config("google-password")} />);
  await user.click(screen.getByRole("button", { name: "Forgot password?" }));
  await user.type(emailInput(), "user@example.com"); await user.click(screen.getByRole("button", { name: "Send reset link" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
  expect(screen.getByText(/If an account uses this address/)).toBeInTheDocument();
  expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("user@example.com", { redirectTo: "https://app.example/auth/callback?next=%2Fcanvas&flow=recovery" });
});
it("gives expired confirmation links a resend path", async () => {
  const user = userEvent.setup(), auth = client();
  render(<LoginForm next="/dashboard" authConfig={config("google-password")} initialScreen="expired-link" flow="signup" />);
  await user.type(emailInput(), "user@example.com"); await user.click(screen.getByRole("button", { name: "Request a new email" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
  expect(auth.resend).toHaveBeenCalledOnce(); expect(auth.signUp).not.toHaveBeenCalled();
});
it("updates matching passwords and keeps mismatches out of the API", async () => {
  const user = userEvent.setup(), auth = client();
  render(<LoginForm next="/dashboard" authConfig={config("google-password")} initialScreen="reset-password" flow="recovery" />);
  await user.type(screen.getByLabelText(/^New password/), "new-secret-pass");
  await user.type(screen.getByLabelText(/^Confirm new password/), "wrong-secret-pass");
  await user.click(screen.getByRole("button", { name: "Update password" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Passwords don’t match"); expect(auth.updateUser).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText(/^Confirm new password/)); await user.type(screen.getByLabelText(/^Confirm new password/), "new-secret-pass");
  await user.click(screen.getByRole("button", { name: "Update password" }));
  expect(await screen.findByRole("heading", { name: "Password updated" })).toBeInTheDocument();
  expect(auth.updateUser).toHaveBeenCalledWith({ password: "new-secret-pass" });
});
it("rechecks session state when a confirmation tab returns to focus", async () => {
  const user = userEvent.setup(), auth = client();
  render(<LoginForm next="/gallery" authConfig={config("password")} initialScreen="sign-up" />);
  await user.type(emailInput(), "user@example.com"); await user.type(screen.getByLabelText(/^Password/), "secret-pass");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  auth.getSession.mockResolvedValue({ data: { session: { access_token: "synthetic-session" } }, error: null });
  fireEvent.focus(window); await waitFor(() => expect(assign).toHaveBeenCalledWith("/gallery"));
});
