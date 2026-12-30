// Offline only. Stop all writers and keep the printed manifest with the database backup.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function inventory(directory) {
  if (!directory) throw Error("Set KAVERO_LOCAL_STORAGE_ROOT to the mounted managed storage directory.");
  const root = await realpath(directory);
  const info = await stat(root, { bigint: true });
  if (!info.isDirectory()) throw Error("The managed storage root must be a directory.");
  const physical = createHash("sha256").update(`${root}|${info.dev}|${info.ino}`).digest("hex");
  const manifest = createHash("sha256");
  let count = 0;
  async function walk(path, prefix) {
    for (const name of (await readdir(path)).sort()) {
      const file = join(path, name);
      const entry = await lstat(file, { bigint: true });
      if (entry.isDirectory()) {
        await walk(file, prefix + name + "/");
        continue;
      }
      if (!entry.isFile()) throw Error("Unexpected link or special file in managed storage.");
      const content = createHash("sha256");
      for await (const chunk of createReadStream(file)) content.update(chunk);
      const after = await lstat(file, { bigint: true });
      if (entry.ino !== after.ino || entry.size !== after.size || entry.ctimeNs !== after.ctimeNs) {
        throw Error("File changed during inventory. Stop writers and retry.");
      }
      manifest.update(JSON.stringify([prefix + name, content.digest("hex")]));
      count++;
    }
  }
  await walk(root, "");
  return { physical, count, digest: manifest.digest("hex") };
}

export function snapshot({physical, count, digest}, prior) {
  let identity = physical;
  if (prior) {
    const match = /^([a-f0-9]{64}):([a-f0-9]{64})$/.exec(prior);
    if (!match || match[1] !== physical) throw Error("Existing restore mapping does not match the source volume.");
    identity = match[2];
  }
  return `v1:${identity}:${count}:${digest}`;
}

export function verify({physical, count, digest}, manifest) {
  const match = /^v1:([a-f0-9]{64}):([0-9]+):([a-f0-9]{64})$/.exec(manifest ?? "");
  if (!match || match[2] !== String(count) || match[3] !== digest) {
    throw Error("Storage does not match the backup. Keep workers and writes stopped.");
  }
  if (!count) throw Error("An empty directory cannot establish the identity of a restored volume.");
  return physical + ":" + match[1];
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [, , action, manifest] = process.argv;
  if (!["snapshot", "verify"].includes(action)) throw Error("Use snapshot or verify <backup-manifest>.");
  const files = await inventory(process.env.KAVERO_LOCAL_STORAGE_ROOT);
  console.log(action === "snapshot" ? snapshot(files, process.env.KAVERO_VERIFIED_STORAGE_RESTORE) : verify(files, manifest));
}
