import type { SupportedProviderId } from "@/lib/provider-key-registry";
import { getBrowserModelCatalog, type BrowserModelCatalogEntry } from "../browser-catalog";
import type { ModelGatewayConfig } from "../types";
import type { ModelGatewayCredentialMode } from "./credential-mode";
import { getAzureOpenAiEnvCredentials, getAzureOpenAiImageEnvCredentials, type AzureOpenAiEnv } from "./azure-routing";
import { getChatControlCapabilities } from "../chat-request-policy";
import type { AzureOpenAiBaseModel } from "@/lib/provider-key-registry";
import { getModelCatalogEntry, NO_SEQUENCE_PLANNER, supportsAzureSequencePlanner } from "../catalog";

export type ModelAvailabilitySource = "saved-key" | "admin-environment" | "local-runtime" | null;
export type ModelUnavailableReason = "gateway-unavailable" | "credentials-required" | "runtime-unavailable" | null;

export type AvailableBrowserModelCatalogEntry = BrowserModelCatalogEntry & {
  availability: {
    active: boolean;
    source: ModelAvailabilitySource;
    reason: ModelUnavailableReason;
    message: string | null;
  };
};

type AvailabilityEnv = AzureOpenAiEnv & {
  KAVERO_GATEWAY_OPENAI_CONFIGURED?: string;
  KAVERO_GATEWAY_GEMINI_CONFIGURED?: string;
  KAVERO_GATEWAY_GROQ_CONFIGURED?: string;
  KAVERO_GATEWAY_OLLAMA_CONFIGURED?: string;
  GEMINI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  GROQ_API_KEY?: string;
  OLLAMA_BASE_URL?: string;
};

export function getAvailableBrowserModelCatalog(input: {
  gateway: ModelGatewayConfig;
  credentialMode: ModelGatewayCredentialMode;
  activeProviderKeyIds: ReadonlySet<SupportedProviderId>;
  env?: AvailabilityEnv;
  azureChatBaseModel?: AzureOpenAiBaseModel | null;
}): AvailableBrowserModelCatalogEntry[] {
  const env = input.env ?? (process.env as AvailabilityEnv);
  const azureModel = input.credentialMode !== "env-only" && input.activeProviderKeyIds.has("azure-openai")
    ? input.azureChatBaseModel
    : getAzureOpenAiEnvCredentials(env)?.baseModel;
  return getBrowserModelCatalog().map((model) => ({
    ...model,
    capabilities: {
      ...model.capabilities,
      ...(model.providerKeyId === "azure-openai" && !supportsAzureSequencePlanner(azureModel)
        ? { sequencePlanner: NO_SEQUENCE_PLANNER } : {}),
      ...(model.capabilities.slots.includes("chatOrchestration")
        ? {
            chatControls: getChatControlCapabilities({
              model: model.provider === "azure-openai"
                ? azureModel ?? model.modelAlias
                : getModelCatalogEntry(model.modelAlias)?.model,
              provider: model.provider,
              transport: input.gateway.status === "disabled" ? "direct-gemini" : "chat-completions",
              usesTools: true,
            }),
          }
        : {}),
    },
    availability: getModelAvailability(model, { ...input, env }),
  }));
}

function getModelAvailability(
  model: BrowserModelCatalogEntry,
  input: {
    gateway: ModelGatewayConfig;
    credentialMode: ModelGatewayCredentialMode;
    activeProviderKeyIds: ReadonlySet<SupportedProviderId>;
    env: AvailabilityEnv;
  },
): AvailableBrowserModelCatalogEntry["availability"] {
  const directGemini = input.gateway.status === "disabled" && model.provider === "gemini";
  if (input.gateway.status !== "configured" && !directGemini) {
    return unavailable("gateway-unavailable", "Configure the model gateway to use this model.");
  }

  if (model.capabilities.requirements.includes("local-runtime")) {
    if (input.credentialMode === "user-required") return unavailable("runtime-unavailable", "This gateway requires a user key and cannot use the local runtime.");
    return input.env.KAVERO_GATEWAY_OLLAMA_CONFIGURED === "1" || hasValue(input.env.OLLAMA_BASE_URL)
      ? active("local-runtime")
      : unavailable("runtime-unavailable", "Start and configure the local model runtime.");
  }

  const saved = Boolean(model.providerKeyId && input.activeProviderKeyIds.has(model.providerKeyId));
  // The disabled-gateway fallback calls Gemini directly with the user's saved key;
  // administrator gateway credentials are not part of that runtime path.
  if (directGemini) {
    return saved
      ? active("saved-key")
      : unavailable("credentials-required", "Add an active Google Gemini key to use this model.");
  }
  if (input.credentialMode !== "env-only" && saved) return active("saved-key");

  const environmentReady = hasEnvironmentCredentials(model, input.env);
  if (input.credentialMode !== "user-required" && environmentReady) return active("admin-environment");

  const providerName = model.providerLabel;
  return unavailable(
    "credentials-required",
    input.credentialMode === "env-only"
      ? `${providerName} administrator credentials are not configured.`
      : `Add an active ${providerName} key to use this model.`,
  );
}

function hasEnvironmentCredentials(model: BrowserModelCatalogEntry, env: AvailabilityEnv) {
  if (model.providerKeyId === "azure-openai") return Boolean(getAzureOpenAiEnvCredentials(env));
  if (model.providerKeyId === "azure-openai-image") return Boolean(getAzureOpenAiImageEnvCredentials(env));
  if (model.provider === "gemini") return env.KAVERO_GATEWAY_GEMINI_CONFIGURED === "1" || hasValue(env.GEMINI_API_KEY);
  if (model.provider === "openai") return env.KAVERO_GATEWAY_OPENAI_CONFIGURED === "1" || hasValue(env.OPENAI_API_KEY);
  if (model.provider === "groq") return env.KAVERO_GATEWAY_GROQ_CONFIGURED === "1" || hasValue(env.GROQ_API_KEY);
  return false;
}

function hasValue(value: string | undefined) {
  return typeof value === "string" && value.trim().length > 0;
}

function active(source: Exclude<ModelAvailabilitySource, null>) {
  return { active: true, source, reason: null, message: null } as const;
}

function unavailable(reason: Exclude<ModelUnavailableReason, null>, message: string) {
  return { active: false, source: null, reason, message } as const;
}
