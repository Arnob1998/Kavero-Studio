import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getGoogleDriveAccountId, reserveGoogleDriveFileId } from "./google-drive-account";
beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());
describe("token-bound Drive identity", () => {
  it("reads the actual token's Drive identity using only the required fields", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ user: { permissionId: "account-a" } }));
    expect(await getGoogleDriveAccountId("captured-token")).toBe("account-a");
    expect(fetch).toHaveBeenCalledWith("https://www.googleapis.com/drive/v3/about?fields=user(permissionId)", expect.objectContaining({ headers: { Authorization: "Bearer captured-token" } }));
  });
  it.each([{}, { user: {} }, { user: { permissionId: null } }])("refuses unverifiable identity", async payload => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(payload));
    await expect(getGoogleDriveAccountId("token")).rejects.toThrow("verify");
  });
  it("reserves an exact file ID before the remote upload", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ids: ["reserved-drive-file"] }));
    expect(await reserveGoogleDriveFileId("token")).toBe("reserved-drive-file");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([[], ["short"], ["reserved-drive-file", "another-drive-file"]].map(ids => [ids] as const))("rejects unexpected reservation responses", async ids => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ids }));
    await expect(reserveGoogleDriveFileId("token")).rejects.toThrow("reserve");
  });
});
