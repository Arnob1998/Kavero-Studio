import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
import { createGoogleDriveFolder, uploadGoogleDriveFile, deleteGoogleDriveFile, GoogleDriveApiError, isGoogleDriveReconnectError } from "./google-drive";
import { googleDriveFailure } from "./google-drive-errors";
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
describe("Drive API helper failures", () => {
  it.each(["upload", "folder", "delete"])("preserves quota reasons from %s responses", async operation => {
    const fetcher = vi.fn(async () => Response.json({ error: { status: "PERMISSION_DENIED", errors: [{ reason: "storageQuotaExceeded" }] } }, { status: 403 }));
    vi.stubGlobal("fetch", fetcher);
    const request = operation === "upload" ? uploadGoogleDriveFile("token", { name: "a.png", mimeType: "image/png", data: Buffer.from([1]), folderId: "folder" }) : operation === "folder" ? createGoogleDriveFolder("token") : deleteGoogleDriveFile("token", "file");
    const error = await request.catch(error => error);
    expect(error).toBeInstanceOf(GoogleDriveApiError);
    expect(isGoogleDriveReconnectError(error)).toBe(false);
    expect(googleDriveFailure(error, "fallback").status).toBe(507);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("keeps delete idempotent when its first acknowledgement is lost", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError("lost response")).mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetcher);
    const pending = deleteGoogleDriveFile("token", "file/with space");
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenLastCalledWith("https://www.googleapis.com/drive/v3/files/file%2Fwith%20space", expect.objectContaining({ method: "DELETE" }));
  });
});
