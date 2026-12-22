// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createStorageConnectionState, readStorageConnectionState, storageStateCookieName } from "./storage-connection-state";
const owner = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-storage-state-signing-key"); });
afterEach(() => { vi.unstubAllEnvs(); });
it("binds provider, account, destination and nonce into a signed request", () => {
  const created = createStorageConnectionState(owner, "/canvas", 1_000_000);
  expect(readStorageConnectionState(created.cookie, created.nonce, 1_000_001)).toMatchObject({ owner, provider: "google-drive", next: "/canvas" });
});
it("rejects modified payloads, changed nonces and expired requests", () => {
  const created = createStorageConnectionState(owner, "/canvas", 1_000_000);
  const [encoded, signature] = created.cookie.split("."); const changed = JSON.parse(Buffer.from(encoded, "base64url").toString()); changed.owner = "22222222-2222-4222-8222-222222222222";
  expect(() => readStorageConnectionState(Buffer.from(JSON.stringify(changed)).toString("base64url") + "." + signature, created.nonce, 1_000_001)).toThrow();
  expect(() => readStorageConnectionState(created.cookie, crypto.randomUUID(), 1_000_001)).toThrow();
  expect(() => readStorageConnectionState(created.cookie, created.nonce, 1_600_001)).toThrow();
  expect(() => readStorageConnectionState(encoded + "." + "é".repeat(43), created.nonce, 1_000_001)).toThrow("no longer valid");
});
it("keeps unsafe return destinations inside the app and uses a host-bound production cookie", () => {
  const created = createStorageConnectionState(owner, "//outside.invalid", 1_000_000);
  expect(readStorageConnectionState(created.cookie, created.nonce, 1_000_001).next).toBe("/dashboard");
  vi.stubEnv("NODE_ENV", "production"); expect(storageStateCookieName()).toMatch(/^__Host-/);
});
