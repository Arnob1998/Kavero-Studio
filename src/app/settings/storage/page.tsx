import type { Metadata } from "next";
import { brand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { storageCapabilities, userStorageProvider } from "@/modules/storage/preference";
import { getDeploymentProfile } from "@/lib/deployment-profile";
import { getSettingsCopy } from "../settings-copy";
import { SettingsShell } from "../settings-shell";
import { StorageSettingsPanel } from "./storage-settings-panel";

// Container deployment settings are supplied at runtime, after the image is built.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `Storage | ${brand.name}`,
  description: "Connect storage for your images and design assets.",
};

export default async function StorageSettingsPage({ searchParams }: { searchParams?: Promise<{ next?: string; storage?: string; drive?: string }> } = {}) {
  const params = searchParams ? await searchParams : {};
  const profile = getDeploymentProfile();
  const { data: { user } } = await (await createClient()).auth.getUser();
  const caps = storageCapabilities();
  const managed = userStorageProvider(user) === "kavero-managed";
  const settingsCopy = getSettingsCopy(profile, managed);

  return (
    <SettingsShell
      active="Storage"
      title="Storage"
      description={settingsCopy.storagePageDescription}
    >
      <StorageSettingsPanel managed={managed} chooser={caps.managed && (caps.drive || !managed)} local={caps.local} driveEnabled={caps.drive} next={params.next} initialResult={(params.storage ?? params.drive) === "connected" ? "connected" : (params.storage ?? params.drive) === "error" ? "error" : undefined} />
    </SettingsShell>
  );
}
