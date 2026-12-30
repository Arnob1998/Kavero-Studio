// @vitest-environment node
import { afterEach, beforeEach, expect, it } from "vitest";
import { cp, mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inventory, snapshot, verify } from "./storage-restore.mjs";
import { bindManagedSaveLocation, managedSaveLocation } from "@/modules/storage/managed/restore-location";

let dir, source, target;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kavero-restore-"));
  source = join(dir, "original");
  target = join(dir, "restored");
  await mkdir(join(source, "images"), { recursive: true });
  await writeFile(join(source, "images", "image.png"), "saved");
  await writeFile(join(source, "record.json"), "{}");
  await cp(source, target, { recursive: true });
});
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

it("preserves the original save identity only on the verified mount across restores", async () => {
  const original = await inventory(source);
  const copy = await inventory(target);
  const manifest = snapshot(original);
  expect(copy.physical).not.toBe(original.physical);
  const mapping = verify(copy, manifest);
  const restored = await bindManagedSaveLocation("local-filesystem", {
    KAVERO_LOCAL_STORAGE_ROOT: target, KAVERO_VERIFIED_STORAGE_RESTORE: mapping,
  });
  expect(restored.location).toBe(original.physical);
  await restored.assertLocation();
  expect(managedSaveLocation(copy.physical)).toBe(copy.physical);
  expect(managedSaveLocation(copy.physical, mapping)).toBe(original.physical);
  expect(snapshot(copy, mapping)).toBe(manifest);
  expect(() => snapshot(original, mapping)).toThrow();
  expect(() => managedSaveLocation(original.physical, mapping)).toThrow();
  expect(() => managedSaveLocation(copy.physical, "invalid")).toThrow();
});

it.each(["missing", "different", "extra", "renamed"])("rejects %s content", async kind => {
  const file = join(target, "images", "image.png");
  if (kind === "missing") await rm(file);
  if (kind === "different") await writeFile(file, "other");
  if (kind === "extra") await writeFile(join(target, "extra"), "extra");
  if (kind === "renamed") await rename(file, join(target, "changed.png"));
  const restored = await inventory(target);
  const original = snapshot(await inventory(source));
  expect(() => verify(restored, original)).toThrow();
});

it("rejects links, invalid manifests and empty replacement directories", async () => {
  const empty = join(dir, "empty");
  await mkdir(empty);
  const files = await inventory(empty);
  expect(() => verify(files, snapshot(files))).toThrow(/empty/);
  expect(() => verify(files, "invalid")).toThrow();
  await symlink(source, join(target, "outside"), process.platform === "win32" ? "junction" : "dir");
  await expect(inventory(target)).rejects.toThrow(/link/);
});
