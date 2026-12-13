import { beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleDriveApiError } from "@/lib/google-drive-errors";
const mocks = vi.hoisted(() => ({ client: vi.fn(), token: vi.fn(), reconnect: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/google-drive", () => ({ getGoogleDriveAccessTokenForUser: mocks.token, markGoogleDriveReconnectRequired: mocks.reconnect }));
import { GET } from "./route";
function request() { return GET(new Request("https://app.test/api/google-drive/files/file"), { params: Promise.resolve({ fileId: "file" }) }); }
beforeEach(() => {
  vi.resetAllMocks();
  const query = { eq: vi.fn(), maybeSingle: vi.fn(async () => ({ data: { id: "image", mime_type: "image/png" }, error: null })) };
  query.eq.mockReturnValue(query);
  mocks.client.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) }, from: () => ({ select: () => query }) });
  mocks.token.mockResolvedValue("private-token");
});
describe("legacy Drive content", () => {
  it.each([[401, "authError", 409, true], [403, "insufficientFilePermissions", 403, false], [403, "storageQuotaExceeded", 507, false], [429, "rateLimitExceeded", 429, false]])("classifies HTTP %s / %s", async (status, reason, expectedStatus, reconnect) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ error: { errors: [{ reason }] } }, { status, headers: { "Retry-After": "60" } }));
    expect((await request()).status).toBe(expectedStatus);
    expect(mocks.reconnect).toHaveBeenCalledTimes(reconnect ? 1 : 0);
  });
  it("does not mistake an infrastructure outage for revoked authorization", async () => {
    mocks.token.mockRejectedValueOnce(new Error("database unavailable"));
    expect((await request()).status).toBe(502);
    expect(mocks.reconnect).not.toHaveBeenCalled();
  });
  it("preserves the reconnect instruction for a revoked refresh token", async () => {
    mocks.token.mockRejectedValueOnce(new GoogleDriveApiError("revoked", 400, "invalid_grant"));
    expect((await request()).status).toBe(409);
  });
});
