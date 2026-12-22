// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ user: vi.fn(), rpc: vi.fn(), exchange: vi.fn(), folder: vi.fn(), email: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.user } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/google-drive", () => ({ exchangeGoogleDriveCode: mocks.exchange, createGoogleDriveFolder: mocks.folder, getGoogleUserEmail: mocks.email, googleDriveFolderName: "Kavero images", googleDriveScope: "drive.file" }));
import { createStorageConnectionState, storageStateCookieName } from "@/lib/storage-connection-state";
import { GET } from "./route";
const owner = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-storage-state-key"); vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://app.example");
  mocks.user.mockResolvedValue({ data: { user: { id: owner } }, error: null }); mocks.rpc.mockResolvedValue({ error: null });
  mocks.exchange.mockResolvedValue({ access_token: "synthetic-access", refresh_token: "synthetic-refresh" }); mocks.folder.mockResolvedValue({ id: "synthetic-folder" }); mocks.email.mockResolvedValue("user@example.com");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
function request({ expired = false, cancelled = false } = {}) {
  const state = createStorageConnectionState(owner, "/canvas?design=original", Date.now() - (expired ? 601000 : 0));
  return new NextRequest(`https://app.example/api/google-drive/callback?${new URLSearchParams({ state: state.nonce, ...(cancelled ? { error: "access_denied" } : { code: "synthetic-code" }) })}`, { headers: { cookie: `${storageStateCookieName()}=${state.cookie}` } });
}
it("returns to the original workspace only after saving the verified owner's connection", async () => {
  const response = await GET(request());
  expect(response.headers.get("location")).toBe("https://app.example/canvas?design=original&storage=connected");
  expect(mocks.rpc).toHaveBeenCalledWith("upsert_google_drive_connection", expect.objectContaining({ p_user_id: owner }));
  expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
});
it("rejects an account change before exchanging the provider code", async () => {
  mocks.user.mockResolvedValue({ data: { user: { id: "22222222-2222-4222-8222-222222222222" } }, error: null });
  const response = await GET(request());
  expect(response.headers.get("location")).toContain("status=account-changed");
  expect(mocks.exchange).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled();
});
it("gives cancellation its own result and does not contact the provider again", async () => {
  const response = await GET(request({ cancelled: true }));
  expect(response.headers.get("location")).toContain("status=cancelled"); expect(mocks.exchange).not.toHaveBeenCalled();
});
it("routes expired or missing requests to a safe result without echoing codes", async () => {
  const response = await GET(request({ expired: true }));
  expect(response.headers.get("location")).toContain("status=expired"); expect(response.headers.get("location")).not.toContain("synthetic-code");
  expect(mocks.exchange).not.toHaveBeenCalled();
});
it("clears the secure host cookie on a failed save and hides provider details", async () => {
  vi.stubEnv("NODE_ENV", "production"); mocks.rpc.mockResolvedValue({ error: { message: "private-provider-canary" } });
  const response = await GET(request());
  expect(response.headers.get("location")).toContain("status=error"); expect(response.headers.get("location")).not.toContain("private-provider-canary");
  expect(response.headers.get("set-cookie")).toContain("__Host-kavero_storage_state="); expect(response.headers.get("set-cookie")).toContain("Secure");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
});
