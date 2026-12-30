import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";

// Bind a verified backup to exactly one restored filesystem. Changing mounts
// invalidates the operator mapping without changing existing save receipts.
export function managedSaveLocation(physical: string, mapping?: string) {
  if (!mapping) return physical;
  const parts = /^([a-f0-9]{64}):([a-f0-9]{64})$/.exec(mapping);
  if (!parts || parts[1] !== physical) {
    throw new Error("Managed storage restore does not match this directory. Verify the restored files again.");
  }
  return parts[2];
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

async function localIdentity(directory: string) {
  const root = await realpath(/* turbopackIgnore: true */ directory);
  const info = await stat(/* turbopackIgnore: true */ root, { bigint: true });
  if (!info.isDirectory()) throw new Error("The original storage directory is unavailable.");
  return digest(`${root}|${info.dev}|${info.ino}`);
}

export async function bindManagedSaveLocation(backendId: string, env: Record<string, string | undefined>) {
  if (backendId === "supabase-storage") {
    const url = env.SUPABASE_INTERNAL_URL || env.NEXT_PUBLIC_SUPABASE_URL;
    if (!url) throw new Error("Managed storage is not configured.");
    return { location: digest(url.replace(/\/$/, "")) };
  }
  const directory = env.KAVERO_LOCAL_STORAGE_ROOT;
  if (backendId !== "local-filesystem" || !directory) throw new Error("The original storage directory is unavailable.");
  const physical = await localIdentity(directory);
  return {
    location: managedSaveLocation(physical, env.KAVERO_VERIFIED_STORAGE_RESTORE),
    // A verified restore preserves the logical ID. Each attempt still uses one physical volume.
    async assertLocation() {
      if (await localIdentity(directory) !== physical) {
        throw new Error("Restore the original storage location to retry this save.");
      }
    },
  };
}
