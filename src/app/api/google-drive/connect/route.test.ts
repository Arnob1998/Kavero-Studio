// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ user: vi.fn(), authorization: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.user } }) }));
vi.mock("@/lib/google-drive", () => ({ getGoogleDriveAuthorizationUrl: mocks.authorization }));
import { GET, POST } from "./route";
import { readStorageConnectionState } from "@/lib/storage-connection-state";
const owner = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-storage-state-key"); vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://app.example"); mocks.user.mockResolvedValue({ data: { user: { id: owner } }, error: null }); mocks.authorization.mockImplementation(nonce => `https://accounts.google.com/o/oauth2/v2/auth?state=${nonce}`); });
afterEach(() => vi.unstubAllEnvs());
it("returns an authorization destination with a signed account-bound cookie", async () => {
  const response = await POST(new Request("https://app.example/api/google-drive/connect?next=/canvas", { method: "POST", headers: { origin: "https://app.example" } }));
  const { authorizationUrl } = await response.json();
  const cookie = response.cookies.get("kavero_storage_state")!.value;
  expect(readStorageConnectionState(cookie, new URL(authorizationUrl).searchParams.get("state"))).toMatchObject({ owner, next: "/canvas" });
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
it("rejects cross-origin launch before session or provider work", async () => {
  const response = await POST(new Request("https://app.example/api/google-drive/connect", { method: "POST", headers: { origin: "https://outside.invalid" } }));
  expect(response.status).toBe(403); expect(mocks.user).not.toHaveBeenCalled(); expect(mocks.authorization).not.toHaveBeenCalled();
});
it("keeps configuration failures on a branded route for browser navigation", async () => {
  mocks.authorization.mockImplementation(() => { throw Error("private-provider-canary"); });
  const response = await GET(new Request("https://app.example/api/google-drive/connect?next=//outside.invalid"));
  expect(response.headers.get("location")).toBe("https://app.example/settings/storage/connection-result?status=error&next=%2Fdashboard");
});
