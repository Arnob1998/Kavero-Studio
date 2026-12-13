import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ connection: vi.fn(), token: vi.fn(), upload: vi.fn(), remove: vi.fn(), account: vi.fn(), reserve: vi.fn() }));
vi.mock("@/lib/google-drive-account", () => ({ getGoogleDriveAccountId: mocks.account, reserveGoogleDriveFileId: mocks.reserve }));
vi.mock("@/lib/google-drive", () => ({
  getGoogleDriveConnection: mocks.connection, getGoogleDriveAccessTokenForUser: mocks.token,
  uploadGoogleDriveFile: mocks.upload, deleteGoogleDriveFile: mocks.remove,
}));
import { prepareDrivePromptReference, deleteDrivePromptReference, readDrivePromptReference, verifyDrivePromptReference } from "./prompt-reference-storage";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.connection.mockResolvedValue({ folder_id: "root", folder_status: "available" });
  mocks.token.mockResolvedValue("private-token");
  mocks.account.mockResolvedValue("original-account");
  mocks.reserve.mockResolvedValue("reserved-drive-file");
  mocks.upload.mockResolvedValue({ id: "reserved-drive-file" });
});
afterEach(() => vi.unstubAllGlobals());
describe("Drive prompt references", () => {
  it("uploads to the connected root and keeps credentials out of persisted context", async () => {
    const plan = await prepareDrivePromptReference("owner", "unique.png", "image/png");
    const stored = await plan.upload(new Uint8Array([1, 2, 3]));
    expect(stored).toMatchObject({ providerId: "google-drive", purpose: "prompt-reference", externalId: "reserved-drive-file" });
    expect(mocks.upload).toHaveBeenCalledWith("private-token", expect.objectContaining({ id: "reserved-drive-file", folderId: "root", name: "unique.png" }));
    expect(JSON.stringify(plan.context)).not.toContain("private-token");
  });
  it("refuses reads and deletes after the connected Google account changes", async () => {
    const plan = await prepareDrivePromptReference("owner", "unique.png", "image/png");
    const ref = await plan.upload(new Uint8Array([1]));
    mocks.account.mockResolvedValue("different-account");
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(readDrivePromptReference("owner", ref)).rejects.toThrow("originally saved");
    await expect(deleteDrivePromptReference("owner", ref)).rejects.toThrow("originally saved");
    expect(fetcher).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("keeps old unbound receipts readable without assigning them a new identity", async () => {
    const fetcher = vi.fn(async () => new Response("legacy")); vi.stubGlobal("fetch", fetcher);
    const ref = { providerId: "google-drive", kind: "connected", purpose: "prompt-reference", objectKey: "legacy-file", status: "available", version: 1 } as const;
    expect(await (await readDrivePromptReference("owner", ref)).text()).toBe("legacy");
    expect(mocks.account).not.toHaveBeenCalled();
  });
  it.each([{}, { sha256Checksum: "different" }, { size: "4" }, { parents: ["different-folder"] }, { trashed: true }, { mimeType: "application/json" }])("checks exact ID, digest, size and folder before adopting a reserved file", async override => {
    const plan = await prepareDrivePromptReference("owner", "unique.png", "image/png");
    const ref = await plan.upload(new Uint8Array([1, 2, 3]));
    const fetcher = vi.fn(async () => Response.json({ id: "reserved-drive-file", sha256Checksum: "expected-digest", size: "3", parents: ["root"], mimeType: "image/png", trashed: false, ...override }));
    vi.stubGlobal("fetch", fetcher);
    expect(await verifyDrivePromptReference("owner", ref, "expected-digest", 3, "image/png")).toBe(Object.keys(override).length === 0);
    expect(fetcher.mock.calls).toHaveLength(1);
  });
  it("refuses unavailable connections before uploading", async () => {
    mocks.connection.mockResolvedValue(null);
    await expect(prepareDrivePromptReference("owner", "unique.png", "image/png")).rejects.toThrow("Connect");
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("reads and deletes the recorded file ID with the owner's token", async () => {
    const plan = await prepareDrivePromptReference("owner", "unique.png", "image/png");
    const ref = await plan.upload(new Uint8Array([1]));
    const fetcher = vi.fn(async () => new Response(new Uint8Array([1])));
    vi.stubGlobal("fetch", fetcher);
    await readDrivePromptReference("owner", ref);
    await deleteDrivePromptReference("owner", ref);
    expect(fetcher).toHaveBeenCalledWith("https://www.googleapis.com/drive/v3/files/reserved-drive-file?alt=media", expect.objectContaining({ headers: { Authorization: "Bearer private-token" } }));
    expect(mocks.remove).toHaveBeenCalledWith("private-token", "reserved-drive-file");
  });
});
