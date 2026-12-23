import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planPromptReferenceUpload, readPromptReferenceObject, deletePromptReferenceObject } from "./prompt-reference-storage";
import type { StoredObjectRef } from "@/modules/storage/storage-provider";

const admin = { auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id, app_metadata: {} } } }) } } };
const mocks = vi.hoisted(() => ({
  managed: vi.fn(), dependencies: vi.fn(), ready: vi.fn(), upload: vi.fn(),
  read: vi.fn(), remove: vi.fn(), drivePlan: vi.fn(), driveRead: vi.fn(), driveDelete: vi.fn(),
}));
vi.mock("@/modules/storage/managed/runtime", () => ({
  resolveRuntimeManagedStorageBackend: mocks.managed, getRuntimeManagedStorageDispatchDependencies: mocks.dependencies,
}));
vi.mock("@/modules/storage/dispatch/storage-object-dispatch", () => ({ readStorageObject: mocks.read, deleteStorageObjects: mocks.remove }));
vi.mock("@/modules/storage/providers/google-drive/prompt-reference-storage", () => ({
  prepareDrivePromptReference: mocks.drivePlan, readDrivePromptReference: mocks.driveRead, deleteDrivePromptReference: mocks.driveDelete,
}));
const id = "11111111-1111-4111-8111-111111111111";
const ref: StoredObjectRef = {
  providerId: "kavero-managed", kind: "managed", purpose: "prompt-reference", objectKey: "original-object",
  status: "available", version: 1, metadata: { backendProviderId: "local-filesystem" },
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.ready.mockResolvedValue({ ready: true });
  mocks.upload.mockImplementation(async input => ({ ref: { ...ref, objectKey: input.metadata.objectKey, path: input.metadata.objectKey, bucket: "kavero-prompt-references" } }));
  mocks.dependencies.mockReturnValue({ ok: true, dependencies: {} });
  mocks.managed.mockReturnValue({ ok: true, backend: { id: "local-filesystem", ensureReady: mocks.ready, uploadObject: mocks.upload } });
});
afterEach(() => vi.unstubAllEnvs());

describe("prompt reference storage selection", () => {
  it("uses the selected managed backend and a dedicated reference purpose", async () => {
    vi.stubEnv("KAVERO_STORAGE_PROVIDER", "kavero-managed");
    const plan = await planPromptReferenceUpload(admin as never, "owner", id, "image/heic");
    await plan.upload(new Uint8Array([1, 2, 3]));
    expect(mocks.upload).toHaveBeenCalledWith(expect.objectContaining({
      purpose: "prompt-reference", mimeType: "image/heic",
      metadata: { objectKey: `users/owner/prompt-reference/prompt-reference-${id}.heic` },
    }));
    expect(plan.context).toMatchObject({ backendProviderId: "local-filesystem" });
  });
  it("uses the connected provider without requiring canvas access", async () => {
    vi.stubEnv("KAVERO_STORAGE_PROVIDER", "google-drive");
    mocks.drivePlan.mockResolvedValue({ context: {}, upload: vi.fn() });
    await planPromptReferenceUpload(admin as never, "owner", id, "image/png");
    expect(mocks.drivePlan).toHaveBeenCalledWith("owner", `prompt-reference-${id}.png`, "image/png");
    expect(mocks.managed).not.toHaveBeenCalled();
  });
  it("does not fall back to another provider when selection is invalid", async () => {
    vi.stubEnv("KAVERO_STORAGE_PROVIDER", "unknown");
    await expect(planPromptReferenceUpload(admin as never, "owner", id, "image/png")).rejects.toThrow("unsupported");
    expect(mocks.drivePlan).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("dispatches reads and deletion using the stored ref after a provider switch", async () => {
    vi.stubEnv("KAVERO_STORAGE_PROVIDER", "google-drive");
    mocks.read.mockResolvedValue({ ok: true, object: { data: new Uint8Array([1, 2, 3]), mimeType: "image/png" } });
    mocks.remove.mockResolvedValue({ ok: true, deleted: 1, unsupportedRefs: [] });
    expect(new Uint8Array(await readPromptReferenceObject("owner", ref) as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
    await deletePromptReferenceObject("owner", ref);
    expect(mocks.read).toHaveBeenCalledWith({ userId: "owner", ref, maxBytes: 7 * 1024 * 1024, dependencies: {} });
    expect(mocks.remove).toHaveBeenCalledWith({ userId: "owner", refs: [ref], dependencies: {} });
    expect(mocks.driveDelete).not.toHaveBeenCalled();
  });
  it("keeps missing files distinct from provider failures", async () => {
    mocks.read.mockResolvedValue({ ok: false, reason: "missing" });
    await expect(readPromptReferenceObject("owner", ref)).rejects.toMatchObject({ code: "missing" });
  });
});
