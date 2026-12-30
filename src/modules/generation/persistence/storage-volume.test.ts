// @vitest-environment node
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { deleteStorageObjects } from "@/modules/storage/dispatch/storage-object-dispatch";
import { bytesSHA, ensureSaveObject, readSaveObject, resolveSaveStorage } from "./save-storage";
import type { StoredObjectRef } from "@/modules/storage/storage-provider";

vi.mock("server-only", () => ({}));

it("refuses a missing or replacement volume and can resume on the original directory", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "kavero-volume-"));
  const root = join(scratch, "mounted"), original = join(scratch, "offline");
  const env = { KAVERO_STORAGE_PROVIDER: "kavero-managed", KAVERO_MANAGED_STORAGE_BACKEND: "local-filesystem", KAVERO_LOCAL_STORAGE_ROOT: root };
  const owner = randomUUID(), bytes = Buffer.from([1,2,3]);
  const objectKey = "users/" + owner + "/generation-saves/" + randomUUID() + "/" + randomUUID() + "/image.png";
  const ref: StoredObjectRef = {
    providerId: "kavero-managed", kind: "managed", purpose: "generated-image", objectKey, path: objectKey,
    bucket: "kavero-generated-images", version: 1, status: "available", metadata: { backendProviderId: "local-filesystem", name: "image.png" },
  };
  try {
    await mkdir(root);
    const first = await resolveSaveStorage(owner, {}, undefined, { env });
    const retry = () => resolveSaveStorage(owner, {}, first.destination, { env: { ...env, KAVERO_STORAGE_PROVIDER: "google-drive" } });
    await ensureSaveObject(first, owner, ref, bytes, "image/png", () => {});
    await rename(root, original);
    await expect(retry()).rejects.toThrow();
    await mkdir(root);
    await expect(retry()).rejects.toThrow("original storage location");
    expect(await readdir(root)).toEqual([]);
    await rename(root, join(scratch, "replacement"));
    await rename(original, root);
    const restored = await retry();
    await ensureSaveObject(restored, owner, ref, bytes, "image/png", () => {});
    expect(await readSaveObject(restored, owner, ref, bytesSHA(bytes), bytes.length, "image/png")).toBe(true);
    const backend = restored.backend!;
    const secondKey = objectKey.replace("image.png", "second.png");
    const second = { ...ref, objectKey: secondKey, path: secondKey };
    await ensureSaveObject(restored, owner, second, bytes, "image/png", () => {});
    const dependencies = { managedBackends: { "local-filesystem": backend } };
    const cleanup = () => deleteStorageObjects({ userId: owner, refs: [ref, second], dependencies });
    const remove = backend.deleteObject.bind(backend);
    vi.spyOn(backend, "deleteObject").mockImplementationOnce(remove).mockRejectedValueOnce(Error("interrupted"));
    expect(await cleanup()).toMatchObject({ ok: false, deleted: 1 });
    expect(await readSaveObject(restored, owner, second, bytesSHA(bytes), bytes.length, "image/png")).toBe(true);
    expect(await cleanup()).toMatchObject({ ok: true, unsupportedRefs: [] });
    expect(await readSaveObject(restored, owner, second, bytesSHA(bytes), bytes.length, "image/png")).toBe(false);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

it("rechecks the mounted volume after a missing file lookup before creating the image", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "kavero-before-create-"));
  const root = join(scratch, "mounted");
  try {
    await mkdir(root);
    const env = { KAVERO_STORAGE_PROVIDER: "kavero-managed", KAVERO_MANAGED_STORAGE_BACKEND: "local-filesystem", KAVERO_LOCAL_STORAGE_ROOT: root };
    const owner = randomUUID();
    const storage = await resolveSaveStorage(owner, {}, undefined, { env });
    const backend = storage.backend!;
    const lookup = backend.readObject.bind(backend);
    vi.spyOn(backend, "readObject").mockImplementationOnce(async request => {
      try {
        return await lookup(request);
      } finally {
        await rename(root, join(scratch, "original"));
        await mkdir(root);
      }
    });
    const key = `users/${owner}/generation-saves/${randomUUID()}/${randomUUID()}/image.png`;
    const ref: StoredObjectRef = {
      providerId: "kavero-managed", kind: "managed", purpose: "generated-image", objectKey: key,
      path: key, bucket: "kavero-generated-images", version: 1, status: "available",
      metadata: { backendProviderId: "local-filesystem", name: "image.png" },
    };
    await expect(ensureSaveObject(storage, owner, ref, Buffer.from([1, 2, 3]), "image/png", () => {}))
      .rejects.toThrow("original storage location");
    expect(await readdir(root)).toEqual([]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
