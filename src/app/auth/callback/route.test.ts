import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ client: vi.fn(), origin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/auth/origin", () => ({ getRequestSiteOrigin: mocks.origin }));
import { GET } from "./route";
beforeEach(() => { vi.clearAllMocks(); mocks.origin.mockReturnValue("https://app.example"); });
it.each(["oauth", "signup"])("exchanges %s codes and keeps the destination local", async flow => {
  const exchange = vi.fn().mockResolvedValue({ error: null }); mocks.client.mockResolvedValue({ auth: { exchangeCodeForSession: exchange } });
  const response = await GET(new Request(`https://app.example/auth/callback?code=synthetic&flow=${flow}&next=//outside.example`));
  expect(exchange).toHaveBeenCalledWith("synthetic"); expect(response.headers.get("location")).toBe("https://app.example/dashboard");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
});
it("routes recovery codes to password update", async () => {
  mocks.client.mockResolvedValue({ auth: { exchangeCodeForSession: vi.fn().mockResolvedValue({ error: null }) } });
  const response = await GET(new Request("https://app.example/auth/callback?code=synthetic&flow=recovery&next=/canvas"));
  expect(response.headers.get("location")).toBe("https://app.example/auth/reset-password?next=%2Fcanvas");
});
it("handles expiry URL errors without exchanging codes or echoing descriptions", async () => {
  const response = await GET(new Request("https://app.example/auth/callback?error_code=otp_expired&error_description=private-canary&flow=signup"));
  const destination = new URL(response.headers.get("location")!);
  expect(destination.pathname).toBe("/auth/auth-code-error"); expect(destination.searchParams.get("reason")).toBe("expired");
  expect(destination.href).not.toContain("private-canary"); expect(mocks.client).not.toHaveBeenCalled();
});
it("handles used codes and missing browser verification separately", async () => {
  for (const [code, reason] of [["flow_state_not_found", "expired"], ["bad_code_verifier", "browser"]]) {
    mocks.client.mockResolvedValue({ auth: { exchangeCodeForSession: vi.fn().mockResolvedValue({ error: { code } }) } });
    const response = await GET(new Request("https://app.example/auth/callback?code=synthetic"));
    expect(new URL(response.headers.get("location")!).searchParams.get("reason")).toBe(reason);
  }
});
it("turns missing codes and unavailable transport into friendly retry screens", async () => {
  const missing = await GET(new Request("https://app.example/auth/callback"));
  expect(new URL(missing.headers.get("location")!).searchParams.get("reason")).toBe("failed");
  mocks.client.mockRejectedValue(Error("private-transport-canary"));
  const failed = await GET(new Request("https://app.example/auth/callback?code=synthetic"));
  expect(failed.headers.get("location")).not.toContain("private-transport-canary");
});
it.each(["signup", "email", "recovery"])("verifies %s email tokens without a browser PKCE verifier", async type => {
  const verify = vi.fn().mockResolvedValue({ error: null });
  const exchange = vi.fn();
  mocks.client.mockResolvedValue({ auth: { verifyOtp: verify, exchangeCodeForSession: exchange } });
  const response = await GET(new Request(`https://app.example/auth/callback?token_hash=synthetic-token&type=${type}&flow=oauth&next=/gallery`));
  expect(verify).toHaveBeenCalledWith({ token_hash: "synthetic-token", type });
  expect(exchange).not.toHaveBeenCalled();
  expect(response.headers.get("location")).toBe(type === "recovery" ? "https://app.example/auth/reset-password?next=%2Fgallery" : "https://app.example/gallery");
});
it.each(["", "email_change", "invite", "unknown"])("rejects unsupported email token type %s before auth calls", async type => {
  const response = await GET(new Request(`https://app.example/auth/callback?token_hash=synthetic-token&type=${type}`));
  expect(mocks.client).not.toHaveBeenCalled();
  expect(new URL(response.headers.get("location")!).searchParams.get("reason")).toBe("failed");
});
it("routes expired recovery tokens to another reset request and does not echo them", async () => {
  mocks.client.mockResolvedValue({ auth: { verifyOtp: vi.fn().mockResolvedValue({ error: { code: "otp_expired" } }) } });
  const response = await GET(new Request("https://app.example/auth/callback?token_hash=synthetic-token&type=recovery&next=//outside.example"));
  const destination = new URL(response.headers.get("location")!);
  expect(destination.searchParams.get("flow")).toBe("recovery");
  expect(destination.searchParams.get("reason")).toBe("expired");
  expect(destination.searchParams.get("next")).toBe("/dashboard");
  expect(destination.href).not.toContain("synthetic-token");
});
