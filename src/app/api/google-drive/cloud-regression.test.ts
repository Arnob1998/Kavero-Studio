vi.mock("server-only", () => ({}));
import { GoogleDriveApiError } from "@/lib/google-drive-errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  getGoogleDriveAuthorizationUrl: vi.fn(),
  getGoogleDriveAccessTokenForUser: vi.fn(),
  getGoogleDriveRefreshToken: vi.fn(),
  revokeGoogleOAuthToken: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: mocks.createClient,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock("@/lib/google-drive", () => ({
  getGoogleDriveAuthorizationUrl: mocks.getGoogleDriveAuthorizationUrl,
  getGoogleDriveAccessTokenForUser: mocks.getGoogleDriveAccessTokenForUser,
  getGoogleDriveRefreshToken: mocks.getGoogleDriveRefreshToken,
  revokeGoogleOAuthToken: mocks.revokeGoogleOAuthToken,
}));

import { GET as connectGET } from "./connect/route";
import { POST as disconnectPOST } from "./disconnect/route";
import { GET as preflightGET } from "./preflight/route";
import { GET as statusGET } from "./status/route";

type DriveConnection = {
  google_email?: string | null;
  folder_id?: string;
  folder_name?: string;
  scope?: string;
  status?: string;
  folder_status?: string | null;
  connected_at?: string;
  updated_at?: string;
} | null;

type GoogleDriveRouteOptions = {
  user?: { id: string } | null;
  generationCount?: number | null;
  driveConnection?: DriveConnection;
};

describe("Google Drive Cloud regression routes", () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getGoogleDriveAuthorizationUrl.mockReturnValue("https://accounts.google.test/oauth?state=state-1");
    mocks.getGoogleDriveAccessTokenForUser.mockResolvedValue("access-token");
    mocks.getGoogleDriveRefreshToken.mockResolvedValue("refresh-token");
    mocks.revokeGoogleOAuthToken.mockResolvedValue(undefined);
    mocks.createAdminClient.mockReturnValue({
      rpc: vi.fn().mockResolvedValue({ error: null }),
    });
    vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-storage-state-key");
    configureGoogleDriveMocks();
  });

  it("redirects unauthenticated Drive connect requests to login with the requested next path", async () => {
    configureGoogleDriveMocks({ user: null });

    const response = await connectGET(
      new Request("https://app.example/api/google-drive/connect?next=/gallery"),
    );

    expect(response.headers.get("location")).toBe(
      "https://app.example/auth/login?next=%2Fsettings%2Fstorage%3Fnext%3D%252Fgallery",
    );
    expect(mocks.getGoogleDriveAuthorizationUrl).not.toHaveBeenCalled();
  });

  it("redirects authenticated Drive connect requests to Google and sets a state cookie", async () => {
    const nonce = "11111111-1111-4111-8111-111111111111";
    const randomUUID = vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce);

    const response = await connectGET(
      new Request("https://app.example/api/google-drive/connect?next=/settings/storage"),
    );

    expect(mocks.getGoogleDriveAuthorizationUrl).toHaveBeenCalledWith(
      nonce,
      "https://app.example/api/google-drive/connect?next=/settings/storage",
    );
    expect(response.headers.get("location")).toBe("https://accounts.google.test/oauth?state=state-1");
    expect(response.headers.get("set-cookie")).toContain("kavero_storage_state=");
    randomUUID.mockRestore();
  });

  it("returns unauthorized from Drive status when signed out", async () => {
    configureGoogleDriveMocks({ user: null });

    const response = await statusGET();
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body).toEqual({ error: "Unauthorized" });
  });

  it("preserves active Drive status response shape with unrestricted usage", async () => {
    configureGoogleDriveMocks({
      generationCount: 7,
      driveConnection: activeDriveConnection(),
    });

    const response = await statusGET();
    const body = await response.json();

    expect(body).toEqual({
      connected: true,
      reconnectRequired: false,
      usage: { used: 7 },
      connection: {
        googleEmail: "user@example.com",
        folderId: "folder-1",
        folderName: "Kavero",
        scope: "drive.file",
        status: "active",
        folderStatus: "ready",
        connectedAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-02T00:00:00.000Z",
      },
    });
  });

  it("preserves reconnect and no-connection Drive status states", async () => {
    configureGoogleDriveMocks({
      generationCount: 2,
      driveConnection: { ...activeDriveConnection(), status: "reconnect_required" },
    });

    const reconnectResponse = await statusGET();
    expect(await reconnectResponse.json()).toMatchObject({
      connected: false,
      reconnectRequired: true,
      usage: { used: 2 },
      connection: {
        status: "reconnect_required",
      },
    });

    configureGoogleDriveMocks({ generationCount: 0, driveConnection: null });

    const disconnectedResponse = await statusGET();
    expect(await disconnectedResponse.json()).toEqual({
      connected: false,
      reconnectRequired: false,
      usage: { used: 0 },
      connection: null,
    });
  });

  it("returns unauthorized from Drive preflight when signed out", async () => {
    configureGoogleDriveMocks({ user: null });

    const response = await preflightGET();
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body).toEqual({ error: "Unauthorized" });
  });

  it("preserves Drive preflight disconnected and reconnect warnings", async () => {
    configureGoogleDriveMocks({ generationCount: 1, driveConnection: null });

    const disconnected = await preflightGET();
    expect(await disconnected.json()).toEqual({
      canSave: false,
      connected: false,
      reconnectRequired: false,
      usage: { used: 1 },
      warning:
        "Google Drive is not connected. This generation will not be saved to Gallery, so download any images you want to keep.",
    });

    configureGoogleDriveMocks({
      generationCount: 1,
      driveConnection: { status: "reconnect_required", folder_status: "ready" },
    });

    const reconnect = await preflightGET();
    expect(await reconnect.json()).toEqual({
      canSave: false,
      connected: true,
      reconnectRequired: true,
      usage: { used: 1 },
      warning:
        "Google Drive needs to be reconnected. This generation will not be saved to Gallery unless Drive is reconnected first.",
    });
  });

  it("does not ask for reconnect when the token service is temporarily unavailable", async () => {
    configureGoogleDriveMocks({ generationCount: 1, driveConnection: activeDriveConnection() });
    mocks.getGoogleDriveAccessTokenForUser.mockRejectedValueOnce(new Error("service unavailable"));
    const response = await preflightGET();
    expect(await response.json()).toMatchObject({ canSave: false, connected: true, reconnectRequired: false, warning: expect.stringContaining("Try again shortly") });
  });

  it("does not report save readiness when no token is returned", async () => {
    configureGoogleDriveMocks({ generationCount: 1, driveConnection: activeDriveConnection() });
    mocks.getGoogleDriveAccessTokenForUser.mockResolvedValueOnce(null);
    expect(await (await preflightGET()).json()).toMatchObject({ canSave: false, reconnectRequired: true });
  });

  it("preserves Drive token failures and allows saving regardless of generation count", async () => {
    configureGoogleDriveMocks({ generationCount: 1, driveConnection: activeDriveConnection() });
    mocks.getGoogleDriveAccessTokenForUser.mockRejectedValueOnce(new GoogleDriveApiError("token expired", 400, "invalid_grant"));

    const tokenFailure = await preflightGET();
    expect(await tokenFailure.json()).toEqual({
      canSave: false,
      connected: true,
      reconnectRequired: true,
      usage: { used: 1 },
      warning:
        "Google Drive needs to be reconnected. This generation will not be saved to Gallery unless Drive is reconnected first.",
    });

    configureGoogleDriveMocks({ generationCount: 20, driveConnection: activeDriveConnection() });

    const unlimited = await preflightGET();
    expect(await unlimited.json()).toEqual({
      canSave: true,
      connected: true,
      reconnectRequired: false,
      usage: { used: 20 },
      warning: null,
    });

    configureGoogleDriveMocks({ generationCount: 3, driveConnection: activeDriveConnection() });

    const canSave = await preflightGET();
    expect(await canSave.json()).toEqual({
      canSave: true,
      connected: true,
      reconnectRequired: false,
      usage: { used: 3 },
      warning: null,
    });
  });

  it("returns unauthorized from Drive disconnect when signed out", async () => {
    configureGoogleDriveMocks({ user: null });

    const response = await disconnectPOST();
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body).toEqual({ error: "Unauthorized" });
  });

  it("disconnects Drive and treats refresh-token or revoke failures as non-fatal", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    mocks.createAdminClient.mockReturnValue({ rpc });
    mocks.getGoogleDriveRefreshToken.mockRejectedValueOnce(new Error("vault unavailable"));

    const noTokenResponse = await disconnectPOST();

    expect(await noTokenResponse.json()).toEqual({ connected: false });
    expect(rpc).toHaveBeenCalledWith("disconnect_google_drive", { p_user_id: "11111111-1111-4111-8111-111111111111" });
    expect(mocks.revokeGoogleOAuthToken).not.toHaveBeenCalled();

    mocks.getGoogleDriveRefreshToken.mockResolvedValueOnce("refresh-token");
    mocks.revokeGoogleOAuthToken.mockRejectedValueOnce(new Error("revocation failed"));

    const revokeFailureResponse = await disconnectPOST();

    expect(await revokeFailureResponse.json()).toEqual({ connected: false });
    expect(mocks.revokeGoogleOAuthToken).toHaveBeenCalledWith("refresh-token");
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});

function configureGoogleDriveMocks(options: GoogleDriveRouteOptions = {}) {
  const user = options.user === undefined ? { id: "11111111-1111-4111-8111-111111111111" } : options.user;
  mocks.createClient.mockResolvedValue(createSupabaseClient({ ...options, user }));
}

function createSupabaseClient(options: GoogleDriveRouteOptions) {
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: options.user ?? null }, error: null })),
    },
    from: vi.fn((table: string) => {
      if (table === "user_drive_connections") {
        return maybeSingleQuery({ data: options.driveConnection ?? null });
      }

      if (table === "generation_runs") {
        return countQuery({ count: options.generationCount ?? 0 });
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
  };
}

function maybeSingleQuery(result: { data: unknown }) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => result),
  };
  return query;
}

function countQuery(result: { count: number | null }) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(async () => result),
  };
  return query;
}

function activeDriveConnection(): NonNullable<DriveConnection> {
  return {
    google_email: "user@example.com",
    folder_id: "folder-1",
    folder_name: "Kavero",
    scope: "drive.file",
    status: "active",
    folder_status: "ready",
    connected_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-06-02T00:00:00.000Z",
  };
}
