import { beforeEach, describe, expect, it, vi } from "vitest";
import { StorageError } from "@/modules/storage/storage-provider";
const mocks = vi.hoisted(() => ({ user: vi.fn(), file: vi.fn(), read: vi.fn(), cleanup: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.user } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/modules/templates/prompt-reference-files", () => ({
  getPromptReferenceFile: mocks.file, cleanupPromptReferences: mocks.cleanup,
  promptReferenceFailure: () => Response.json({ error: "Storage unavailable" }, { status: 502 }),
}));
vi.mock("@/modules/templates/prompt-reference-storage", () => ({ readPromptReferenceObject: mocks.read }));
import { GET } from "./[referenceId]/route";
import { POST as cleanup } from "./cleanup/route";
const id = "11111111-1111-4111-8111-111111111111";
const context = { params: Promise.resolve({ referenceId: id }) };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
  mocks.file.mockResolvedValue({ state: "available", storage_ref: { objectKey: "owned" }, mime_type: "image/png" });
  mocks.read.mockResolvedValue(new Uint8Array([1, 2, 3]));
});
describe("owned prompt reference routes", () => {
  it("streams authenticated files without a canvas or plan gate", async () => {
    const response = await GET(new Request("http://localhost/"), context);
    expect(response.status).toBe(200);
    expect(mocks.file).toHaveBeenCalledWith({}, "owner", id);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
  it("returns 404 before reading a file not owned by the caller", async () => {
    mocks.file.mockResolvedValue(null);
    expect((await GET(new Request("http://localhost/"), context)).status).toBe(404);
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("requires authentication for read and cleanup", async () => {
    mocks.user.mockResolvedValue({ data: { user: null }, error: null });
    expect((await GET(new Request("http://localhost/"), context)).status).toBe(401);
    expect((await cleanup()).status).toBe(401);
    expect(mocks.cleanup).not.toHaveBeenCalled();
  });
  it("keeps missing files visible as a reference failure", async () => {
    mocks.read.mockRejectedValue(new StorageError("Missing", { code: "missing", providerId: "kavero-managed" }));
    expect((await GET(new Request("http://localhost/"), context)).status).toBe(404);
  });
  it("explains an account mismatch without reporting the reference as deleted", async () => {
    mocks.read.mockRejectedValueOnce(new StorageError("Connect the Google account that originally saved this reference.", { code: "permission_denied", providerId: "google-drive" }));
    const response = await GET(new Request("http://localhost/"), context);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: expect.stringContaining("originally saved") });
  });
  it("scopes opportunistic cleanup to the signed-in account", async () => {
    mocks.cleanup.mockResolvedValue({ deleted: 0, pending: 1 });
    expect((await cleanup()).status).toBe(200);
    expect(mocks.cleanup).toHaveBeenCalledWith({}, "owner");
  });
});
