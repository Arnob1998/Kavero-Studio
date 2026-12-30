import type { Metadata } from "next";
import { brand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { localGenerationUIEnabled } from "@/modules/model-providers/local/enabled";
import { connectWebsiteEnabled } from "@/modules/model-providers/local/connect/computer-service";
import { ModelHub } from "@/modules/model-providers/local/model-hub";
import {setupGate} from '@/modules/model-providers/local/connect/setup-contract';
import { StudioProviderSettingsPanel } from "./studio-provider-settings-panel";
import { SettingsShell } from "../settings-shell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `Model Hub | ${brand.name}`, description: "Manage local models, remote computers, cloud providers and model defaults." };

export default async function ModelsPage({ searchParams }: { searchParams: Promise<{ source?: string }> }) {
  const query = await searchParams;
  const client = await createClient(), { data: { user } } = await client.auth.getUser();
  return <SettingsShell active="Model Hub" title="Model Hub" description="Manage model connections and choose defaults for generation and assistance.">
    <ModelHub connectEnabled={connectWebsiteEnabled()} connectSetupEnabled={connectWebsiteEnabled()&&!setupGate()} localEnabled={localGenerationUIEnabled()} ownerId={user?.id} initialSource={query.source === "cloud" ? "cloud" : query.source === 'remote' || query.source === 'computers' ? 'remote' : undefined} cloudPanel={<StudioProviderSettingsPanel />} />
  </SettingsShell>;
}
