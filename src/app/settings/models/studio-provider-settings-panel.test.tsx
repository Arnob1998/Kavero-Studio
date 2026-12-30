import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StudioProviderSettingsPanel } from "./studio-provider-settings-panel";

afterEach(() => { vi.unstubAllGlobals(); });

it.each([true, false])("shows ChatGPT only when offered by Studio (enabled=%s)", async (enabled) => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(
    url === "/api/provider-keys" ? { providers: [], providerKeys: [] } : {
      ...(enabled ? { chatgpt: { returning: true } } : {}),
      gateway: { status: "configured", gateway: "litellm", configured: true, issues: [] },
      credentialMode: "env-or-user",
      catalog: [],
      selected: { chatOrchestrationModelAlias: "", imageGenerationModelAlias: "" },
    },
  )));

  render(<StudioProviderSettingsPanel />);
  const panel = screen.getByRole("heading", { name: "API providers" }).closest("section");
  await waitFor(() => expect(panel).toHaveAttribute("aria-busy", "false"));
  expect(screen.getAllByRole("combobox")).toHaveLength(2);
  const action = screen.queryByRole("button", { name: "Continue with ChatGPT" });
  if (enabled) expect(action).toBeVisible();
  else expect(action).toBeNull();
});
