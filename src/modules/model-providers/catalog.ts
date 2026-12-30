import type { ModelCatalogEntry, ModelCapabilitySlot } from "./types";
import { getImageModelCapabilities, imageModelCapabilities } from "./image-capabilities";

export const DEFAULT_CHAT_ORCHESTRATION_MODEL_ALIAS = "kavero-chat-orchestration-default";
export const DEFAULT_IMAGE_GENERATION_MODEL_ALIAS = "kavero-image-generation-default";
export const AZURE_OPENAI_CHAT_MODEL_ALIAS = "kavero-chat-azure-openai";
export const OPENAI_GPT_5_6_MODEL_ALIASES = {
  sol: "kavero-chat-openai-gpt-5-6-sol",
  terra: "kavero-chat-openai-gpt-5-6-terra",
  luna: "kavero-chat-openai-gpt-5-6-luna",
} as const;

// The Azure planner contract is covered only for the Sol deployment profile.
export function supportsAzureSequencePlanner(baseModel: string | null | undefined) {
  return baseModel === "gpt-5.6-sol";
}

export const NO_SEQUENCE_PLANNER = {
  eligible: false,
  eligibility: "not-verified",
  supportsSchemaConstrainedOutput: false,
  imageInput: {
    eligible: false,
    maximumImages: { source: "unknown", value: null },
    supportedMimeTypes: [],
    maximumBytesPerImage: { source: "unknown", value: null },
    maximumTotalBytes: { source: "unknown", value: null },
  },
} as const;

const VERIFIED_MULTIMODAL_SEQUENCE_PLANNER = {
  eligible: true,
  eligibility: "verified",
  supportsSchemaConstrainedOutput: true,
  imageInput: {
    eligible: true,
    maximumImages: { source: "application-cap", value: 8 },
    supportedMimeTypes: ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"],
    maximumBytesPerImage: { source: "application-cap", value: 10 * 1024 * 1024 },
    maximumTotalBytes: { source: "application-cap", value: 32 * 1024 * 1024 },
  },
} as const;

export const modelCatalog = [
  {
    provider: "gemini",
    model: "gemini/gemini-3.1-pro-preview",
    modelAlias: DEFAULT_CHAT_ORCHESTRATION_MODEL_ALIAS,
    displayLabel: "Gemini 3.1 Pro Preview",
    capabilities: {
      slots: ["chatOrchestration"],
      supportsTools: true,
      supportsStructuredJson: true,
      supportsMultimodalImageInput: true,
      supportsImageOutput: false,
      supportsStreaming: true,
      requirements: ["provider-key"],
      sequencePlanner: VERIFIED_MULTIMODAL_SEQUENCE_PLANNER,
    },
  },
  ...imageModelCapabilities.map((image) => ({
    provider: image.provider,
    model: image.provider === "gemini" ? `gemini/${image.model}` : image.model,
    modelAlias: image.modelAlias,
    displayLabel: image.displayLabel,
    capabilities: {
      slots: ["imageGeneration"],
      supportsTools: false,
      supportsStructuredJson: false,
      supportsMultimodalImageInput: image.supportsReferenceEditing,
      supportsImageOutput: true,
      supportsStreaming: image.streaming,
      requirements: ["provider-key"],
      sequencePlanner: NO_SEQUENCE_PLANNER,
    },
  } as const)),
  ...([
    ["gpt-6.3-astra", "kavero-chat-openai-gpt-6-3-astra", "GPT-6.3 Astra"],
    ["gpt-6.2-sol", "kavero-chat-openai-gpt-6-2-sol", "GPT-6.2 Sol"],
    ["gpt-6-luna", "kavero-chat-openai-gpt-6-luna", "GPT-6 Luna"],
    ["gpt-5.6-sol", OPENAI_GPT_5_6_MODEL_ALIASES.sol, "GPT-5.6 Sol"],
    ["gpt-5.6-terra", OPENAI_GPT_5_6_MODEL_ALIASES.terra, "GPT-5.6 Terra"],
    ["gpt-5.6-luna", OPENAI_GPT_5_6_MODEL_ALIASES.luna, "GPT-5.6 Luna"],
  ] as const).map(([model, modelAlias, displayLabel]) => ({
    provider: "openai" as const,
    model,
    modelAlias,
    displayLabel,
    capabilities: {
      slots: ["chatOrchestration"] as const,
      supportsTools: true,
      supportsStructuredJson: true,
      supportsMultimodalImageInput: true,
      supportsImageOutput: false,
      supportsStreaming: true,
      requirements: ["provider-key"] as const,
      sequencePlanner: NO_SEQUENCE_PLANNER,
    },
  })),
  {
    provider: "groq",
    model: "groq/openai/gpt-oss-20b",
    modelAlias: "kavero-chat-groq-gpt-oss-20b",
    displayLabel: "Groq GPT-OSS 20B",
    capabilities: {
      slots: ["chatOrchestration"],
      supportsTools: true,
      supportsStructuredJson: true,
      supportsMultimodalImageInput: false,
      supportsImageOutput: false,
      supportsStreaming: true,
      requirements: ["provider-key"],
      sequencePlanner: NO_SEQUENCE_PLANNER,
    },
  },
  {
    provider: "azure-openai",
    model: "gpt-4o",
    modelAlias: AZURE_OPENAI_CHAT_MODEL_ALIAS,
    displayLabel: "Azure OpenAI deployment",
    capabilities: {
      slots: ["chatOrchestration"],
      supportsTools: true,
      supportsStructuredJson: true,
      supportsMultimodalImageInput: true,
      supportsImageOutput: false,
      supportsStreaming: true,
      requirements: ["provider-key"],
      sequencePlanner: VERIFIED_MULTIMODAL_SEQUENCE_PLANNER,
    },
  },
  ...([
    ["ollama_chat/llama3.1", "kavero-chat-ollama-example", "Ollama Llama 3.1"],
    ["ollama_chat/qwen3:8b", "kavero-chat-ollama-qwen3-8b", "Ollama Qwen3 8B"],
  ] as const).map(([model, modelAlias, displayLabel]) => ({
    provider: "ollama",
    model,
    modelAlias,
    displayLabel,
    capabilities: {
      slots: ["chatOrchestration"],
      supportsTools: false,
      supportsStructuredJson: true,
      supportsMultimodalImageInput: false,
      supportsImageOutput: false,
      supportsStreaming: true,
      requirements: ["local-runtime"],
      sequencePlanner: NO_SEQUENCE_PLANNER,
    },
  } as const)),
] as const satisfies readonly ModelCatalogEntry[];

export type ModelAlias = (typeof modelCatalog)[number]["modelAlias"];

export function getModelCatalogEntry(modelAlias: string): ModelCatalogEntry | null {
  return modelCatalog.find((entry) => entry.modelAlias === modelAlias) ?? null;
}

/** Static model facts for workflow preflight. These do not authorize execution. */
export function getCatalogModelFacts(modelAlias: string) {
  const model = getModelCatalogEntry(modelAlias);
  if (!model) return null;
  return { ...model, image: getImageModelCapabilities(modelAlias) };
}

export function getModelsForCapability(slot: ModelCapabilitySlot): readonly ModelCatalogEntry[] {
  return modelCatalog.filter((entry) =>
    (entry.capabilities.slots as readonly ModelCapabilitySlot[]).includes(slot),
  );
}

export function getDefaultModelAliasForSlot(slot: ModelCapabilitySlot): ModelAlias {
  return slot === "imageGeneration"
    ? DEFAULT_IMAGE_GENERATION_MODEL_ALIAS
    : DEFAULT_CHAT_ORCHESTRATION_MODEL_ALIAS;
}
