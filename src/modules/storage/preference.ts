import type { User } from "@supabase/supabase-js";
import { workspaceStorageProvider, type DeploymentProfileEnv } from "@/lib/deployment-profile";
import { createAdminClient } from "@/lib/supabase/admin";

export function storageCapabilities(env: DeploymentProfileEnv = process.env) {
  const configured = workspaceStorageProvider(env);
  const backend = env.KAVERO_MANAGED_STORAGE_BACKEND?.trim();
  const local = backend === "local-filesystem";
  const managed = (configured === "kavero-managed" || !!backend) &&
    (!backend || backend === "supabase-storage" || (local && !!env.KAVERO_LOCAL_STORAGE_ROOT?.trim()));
  const drive = !!(env.GOOGLE_DRIVE_CLIENT_ID?.trim() && env.GOOGLE_DRIVE_CLIENT_SECRET?.trim());
  return { configured, managed, drive, local };
}

export function userStorageProvider(user?: Pick<User, "app_metadata"> | null, env: DeploymentProfileEnv = process.env) {
  const { configured, managed, drive } = storageCapabilities(env);
  const selected = user?.app_metadata?.studio_storage;
  if (selected === "google-drive" || selected === "kavero-managed") {
    // Never redirect writes to another destination when an operator removes a backend.
    if (selected === "google-drive" ? !drive : !managed) return "unavailable";
    return selected;
  }
  return configured;
}

export async function ownerStorageProvider(owner: string, admin = createAdminClient()) {
  const { data, error } = await admin.auth.admin.getUserById(owner);
  if (error || !data.user || data.user.id !== owner) throw new Error("Could not verify storage preference.");
  return userStorageProvider(data.user);
}
