"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getGoogleDriveConnection } from "@/lib/google-drive";
import { storageCapabilities, userStorageProvider } from "@/modules/storage/preference";
import { resolveRuntimeManagedStorageBackend } from "@/modules/storage/managed/runtime";

export async function storageOptions() {
  const { data: { user }, error } = await (await createClient()).auth.getUser();
  if (error || !user) throw new Error("Sign in to manage storage.");
  const { managed, drive, local } = storageCapabilities();
  let driveError = false;
  const connection = drive ? await getGoogleDriveConnection(user.id).catch(() => { driveError = true; return null; }) : null;
  return { driveError, localGeneration: process.env.KAVERO_LOCAL_GENERATION_ENABLED === "1", owner: user.id, managed, drive, local, current: userStorageProvider(user),
    folder: connection?.folder_status === "available" ? connection.folder_id : null,
    email: connection?.google_email ?? null };
}

export async function chooseStorage(owner: string, provider: string, folder: string | null) {
  const options = await storageOptions();
  if (options.owner !== owner) return false;
  const admin = createAdminClient();
  if (provider === "google-drive") {
    if (!options.drive || !folder || options.folder !== folder) return false;
  } else if (provider === "kavero-managed" && options.managed) {
    const result = resolveRuntimeManagedStorageBackend({ admin });
    if (!result.ok) return false;
    await result.backend.ensureReady({ userId: owner, purpose: "generated-image" });
  } else return false;
  const { error, data } = await admin.auth.admin.updateUserById(owner, { app_metadata: { studio_storage: provider } });
  return !error && data.user?.app_metadata.studio_storage === provider;
}
