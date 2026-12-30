"use client";

import { ChatGPTPanel } from "@/modules/chatgpt/connection-panel";
import { ProviderSettingsPanel } from "../api-keys/provider-settings-panel";

export function StudioProviderSettingsPanel() {
  return (
    <ProviderSettingsPanel
      renderConnection={({ chatgpt }) => chatgpt ? <ChatGPTPanel plan={chatgpt} /> : null}
    />
  );
}
