import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chooseStorage, storageOptions } from "./storage-actions";
import { userStorageProvider } from "@/modules/storage/preference";

const mocks = vi.hoisted(() => ({ drive: vi.fn(), update: vi.fn(), ready: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "owner", app_metadata: {} } } }) } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ auth: { admin: { updateUserById: mocks.update } } }) }));
vi.mock("@/lib/google-drive", () => ({ getGoogleDriveConnection: mocks.drive }));
vi.mock("@/modules/storage/managed/runtime", () => ({ resolveRuntimeManagedStorageBackend: () => ({ ok: true, backend: { ensureReady: mocks.ready } }) }));

beforeEach(() => {
  vi.stubEnv("KAVERO_DEPLOYMENT_PROFILE", "local-first");
  vi.stubEnv("KAVERO_STORAGE_PROVIDER", "");
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_ID", "test");
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "test");
  mocks.drive.mockResolvedValue({ folder_status: "available", folder_id: "original" });
  mocks.update.mockImplementation(async (id, data) => ({ data: { user: { id, ...data } } }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("retains deployment defaults for other owners and fails closed if a selected provider disappears", async () => {
  expect((await storageOptions()).current).toBe("kavero-managed");
  const owner = { app_metadata: { studio_storage: "google-drive" } };
  expect(userStorageProvider(owner)).toBe("google-drive");
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "");
  expect(userStorageProvider(owner)).toBe("unavailable");
  expect(await chooseStorage("owner", "google-drive", "original")).toBe(false);
  expect(mocks.update).not.toHaveBeenCalled();
});
it("checks owner and folder again before switching and never disconnects the original account", async () => {
  expect(await chooseStorage("other", "google-drive", "original")).toBe(false);
  expect(await chooseStorage("owner", "google-drive", "replaced")).toBe(false);
  expect(mocks.update).not.toHaveBeenCalled();
  expect(await chooseStorage("owner", "google-drive", "original")).toBe(true);
  expect(await chooseStorage("owner", "kavero-managed", null)).toBe(true);
  expect(mocks.ready).toHaveBeenCalledOnce();
  expect(mocks.update).toHaveBeenLastCalledWith("owner", { app_metadata: { studio_storage: "kavero-managed" } });
});
it("distinguishes Drive lookup failures and leaves managed storage available", async () => {
  mocks.drive.mockRejectedValue(Error("offline"));
  expect(await storageOptions()).toMatchObject({ driveError: true, managed: true });
  expect(await chooseStorage("owner", "google-drive", "original")).toBe(false);
  expect(await chooseStorage("owner", "kavero-managed", null)).toBe(true);
});
