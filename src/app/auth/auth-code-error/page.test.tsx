import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
vi.mock("@/lib/auth/config", () => ({ getAuthModeConfig: () => ({ mode: "google-password", googleEnabled: true, passwordEnabled: true }) }));
vi.mock("../auth-shell", () => ({ AuthShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
import Page from "./page";
it("restarts Google for expired OAuth attempts instead of sending confirmation email", async () => {
  render(await Page({ searchParams: Promise.resolve({ reason: "expired", flow: "oauth" }) }));
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Request a new email" })).not.toBeInTheDocument();
});
it("offers a new confirmation email for expired signup links", async () => {
  render(await Page({ searchParams: Promise.resolve({ reason: "expired", flow: "signup" }) }));
  expect(screen.getByRole("button", { name: "Request a new email" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: /Email/ })).toBeInTheDocument();
});
it("offers recovery email in the current browser when the original verifier is missing", async () => {
  render(await Page({ searchParams: Promise.resolve({ reason: "browser", flow: "recovery" }) }));
  expect(screen.getByRole("heading", { name: "Try a fresh email link" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Request a new email" })).toBeInTheDocument();
  expect(screen.getByText("Request a fresh password reset link.")).toBeInTheDocument();
});
