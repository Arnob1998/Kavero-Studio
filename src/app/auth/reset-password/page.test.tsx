import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/config", () => ({ getAuthModeConfig: () => ({ mode: "google-password", googleEnabled: true, passwordEnabled: true }) }));
vi.mock("../auth-shell", () => ({ AuthShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
import Page from "./page";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.redirect.mockImplementation(() => { throw new Error("redirected"); });
});

it("offers another recovery email when the verified session has expired", async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: { code: "session_not_found" } });
  await expect(Page({ searchParams: Promise.resolve({ next: "//outside.example" }) })).rejects.toThrow("redirected");
  expect(mocks.redirect).toHaveBeenCalledWith("/auth/auth-code-error?reason=expired&flow=recovery&next=%2Fdashboard");
});

it("shows password fields only after verifying the authenticated user", async () => {
  mocks.getUser.mockResolvedValue({ data: { user: { id: "synthetic-user" } }, error: null });
  render(await Page({ searchParams: Promise.resolve({ next: "/gallery" }) }));
  expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeInTheDocument();
  expect(screen.getByLabelText(/^New password/)).toHaveAttribute("autocomplete", "new-password");
  expect(mocks.redirect).not.toHaveBeenCalled();
});
