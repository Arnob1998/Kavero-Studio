import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), access: vi.fn(), admin: vi.fn(), token: vi.fn(), upload: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/canvas/api", () => ({ CANVAS_LIMITS: { driveAssetBytesPerFile: 10 * 1024 * 1024 }, getCanvasUser: mocks.user, requireCanvasAccess: mocks.access, requireCanvasAdmin: mocks.admin, jsonError: (error: string, status: number) => Response.json({ error }, { status }) }));
vi.mock("@/lib/google-drive", () => ({ getGoogleDriveAccessTokenForUser: mocks.token, uploadGoogleDriveFile: mocks.upload, deleteGoogleDriveFile: mocks.remove,
  getGoogleDriveConnection: async () => ({ canvas_folder_id: "canvas-folder", canvas_folder_status: "available" }),
  createGoogleDriveFolder: vi.fn(), googleDriveCanvasFolderName: "Canvas", isGoogleDriveMissingError: vi.fn(() => false), isGoogleDriveReconnectError: vi.fn(() => false), markGoogleDriveReconnectRequired: vi.fn(), markGoogleDriveCanvasFolderMissing: vi.fn(), updateGoogleDriveCanvasFolder: vi.fn() }));
import { POST } from "./route";
function request() { const form = new FormData(); form.append("file", new File(["pixels"], "photo.png", { type: "image/png" })); return { headers: new Headers(), formData: async () => form } as unknown as Request; }
function setup() {
  const insert = vi.fn(async (_row: Record<string, unknown>): Promise<{ error: unknown }> => ({ error: null }));
  const read = vi.fn(async (): Promise<{ data: Record<string, unknown> | null; error: unknown }> => ({ data: null, error: null }));
  const query = { eq: vi.fn(), maybeSingle: read }; query.eq.mockReturnValue(query);
  const connectionQuery = { eq: vi.fn(), maybeSingle: vi.fn(async () => ({ data: { status: "active" } })) }; connectionQuery.eq.mockReturnValue(connectionQuery);
  const admin = { from: (table: string) => table === "user_drive_connections" ? { select: () => connectionQuery } : { insert, select: () => query } };
  mocks.admin.mockReturnValue({ admin });
  return { insert, read, query };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "owner" }); mocks.access.mockResolvedValue({ response: null });
  mocks.token.mockResolvedValue("captured-token"); mocks.upload.mockResolvedValue({ id: "this-upload" }); mocks.remove.mockResolvedValue(undefined);
});
describe("legacy canvas upload metadata recovery", () => {
  it("confirms a committed row after its response is lost", async () => {
    const db = setup(); db.insert.mockResolvedValueOnce({ error: new Error("lost acknowledgement") });
    db.read.mockImplementation(async () => ({ data: db.insert.mock.calls[0][0], error: null }));
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ provider: "google-drive", url: expect.stringContaining("/api/canvas/assets/") });
    expect(db.insert).toHaveBeenCalledTimes(1);
    expect(db.query.eq).toHaveBeenCalledWith("user_id", "owner");
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("preserves the exact uploaded file when insert status remains unknown", async () => {
    const db = setup(); db.insert.mockResolvedValue({ error: new Error("database unavailable") });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ recovery: { assetId: expect.any(String) } });
    expect(db.insert).toHaveBeenCalledTimes(1);
    expect(db.insert.mock.calls[0][0].drive_file_id).toBe("this-upload");
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("cleans only this upload after a definite rejection and confirmed absence", async () => {
    const db = setup(); db.insert.mockResolvedValueOnce({ error: { code: "23514" } });
    expect((await POST(request())).status).toBe(500);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith("captured-token", "this-upload");
  });
  it("does not clean after a rejection if reconciliation is unavailable", async () => {
    const db = setup(); db.insert.mockResolvedValueOnce({ error: { code: "23514" } });
    db.read.mockResolvedValueOnce({ data: null, error: new Error("database unavailable") });
    expect((await POST(request())).status).toBe(503);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
