"use client";
import { useLibraryOwner } from "@/modules/shared/library-query-boundary";
import { invalidateLibrary, isLibraryOwner } from "@/modules/shared/library-query-cache";
import { GenerationSaveControls } from "./generation-save-controls";
import { useGenerationSubmissions } from "./use-generation-submissions";
import { SubmissionRecoveryPanel } from "./submission-recovery-panel";
import { useSaveRecovery } from "./use-save-recovery";

import Link from "next/link";
import type { ChangeEvent, ComponentType, DragEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  BadgePlus,
  BrainCircuit,
  Check,
  ChevronDown,
  Columns2,
  CornerDownLeft,
  Download,
  Edit3,
  Eye,
  FileText,
  HardDrive,
  Images,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  LogIn,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
  RectangleHorizontal,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  TriangleAlert,
  Trash2,
  WandSparkles,
  X,
} from "lucide-react";
import { DynamicIcon } from "lucide-react/dynamic";
import type { IconName } from "lucide-react/dynamic";
import { PromptComposer } from "@/components/headless/prompt-composer";
import { SiteNav } from "@/components/site-nav";
import { FloatingTooltip } from "@/components/unlumen-ui/floating-tooltip";
import { brand } from "@/lib/brand";
import { getBrowserImageModelByAlias, getBrowserImageModelByLegacyId, getBrowserImageModels, normalizeBrowserImageUiSettings, type BrowserImageModel } from "@/modules/model-providers/image-browser";
import { useModelProviderSettings } from "@/modules/model-providers/browser-settings";
import type {
  DrivePreflightResponse,
  GateDialog,
  GenerateApiError,
  GenerateApiResponse,
  GeneratedImage,
  GeneratedPanelMode,
  GenerationRun,
  ModelId,
  PresetReferenceImage,
  PromptPreset,
  PromptRefinerAnswer,
  PromptRefinerApiResponse,
  PromptRefinerState,
  PromptTemplateRecord,
  PromptThumbnailIcon,
  ReferenceImage,
  SettingKey,
  UploadStatus,
  WorkspaceStatusResponse,
} from "../types";
import {
  DEFAULT_PROMPT_ICON,
  PROMPT_ICON_COLORS,
  formatBytes,
  getPresetReferenceSource,
  isPromptIconName,
  isSupportedImageMimeType,
  maxReferenceImageBytes,
  normalizePromptIcon,
  promptIconLabel,
  promptIconNames,
  promptTemplateToPreset,
  readFileAsDataUrl,
} from "../utils/client-helpers";
import { ensureGenerateStorageReady } from "../utils/generate-storage-policy";
import { appendUniqueItems } from "@/modules/shared/list-items";
import { loadPromptLibraryPage, loadPromptPreset, preparePromptReferenceInputs, recoverPreparedPromptReferences, queuePromptReferenceCleanup } from "../services/prompt-library";
import { maxPromptReferenceImages } from "@/modules/templates/prompt-template-limits";
import {
  shouldBlockImageGenerationForMissingGeminiKey,
  shouldOpenImageGenerationGeminiKeyGate,
  shouldOpenPromptRefinerGeminiKeyGate,
} from "../utils/prompt-refiner-policy";
import { ModelQuickPicker } from "./model-quick-picker";
import { generationImageOptions } from './generation-model-options';
import {localProfiles, localProfile, type LocalProfile} from '@/modules/model-providers/local/browser-profiles';
import { useLocalGeneration } from "../local/local-generation-panel";
import { useAvailableLocalModels } from '../local/use-available-local-models';
import { LocalWorkspaceActions, LocalWorkspaceSetup } from '../local/local-workspace-controls';
import { localWorkspaceRun } from '../local/shared-workspace';
import { ConnectGenerationPanel } from "../connect/connect-generation-panel";
import { localSourceBlockReason, localProgressMessage } from "../local/capabilities";
import { GenerationResultsWorkspace } from "./generation-results-workspace";
import { SequencePlannerPanel, SequenceToggle, type SequenceExecutionViewState, type SequenceExecutionVisual, type SequencePlannerViewState } from "./sequence-planner-panel";
import { SequenceImportDialog } from "./sequence-import-dialog";
import { selectedImportTotal } from "../sequence/import-policy";
import { buildSequenceFramePrompt, clearRecentSequenceId, getRecentSequenceId, loadSequenceLocalSources, saveSequenceLocalSources, SEQUENCE_PRODUCT_LIMITS, selectSequenceReferences, shouldSuggestSequence, type SequencePersistenceRecord, type SequencePlanDraft, type SequencePlannerReferenceInput, type SequenceReferenceRole } from "../sequence";

// TEMP: Hide the prompt chatbox/hover only on the generation workspace. Set this to false to restore it there.
const hidePromptComposerDuringGeneration = true;

function createReferenceClientId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `reference-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getSequenceReferenceId(image: ReferenceImage, index: number) {
  return image.clientId ?? `sequence-reference-${index + 1}`;
}

class SequenceFrameError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

const llmProviderReferenceImages: PresetReferenceImage[] = [
  {
    name: "Claude AI",
    src: "/llm-providers/claude-ai-icon.png",
    mimeType: "image/png",
    size: 17416,
  },
  {
    name: "Google Gemini",
    src: "/llm-providers/google-gemini-icon.png",
    mimeType: "image/png",
    size: 59220,
  },
  {
    name: "Grok",
    src: "/llm-providers/grok-icon.png",
    mimeType: "image/png",
    size: 22238,
  },
  {
    name: "Hugging Face",
    src: "/llm-providers/huggingface-icon.png",
    mimeType: "image/png",
    size: 39529,
  },
  {
    name: "OpenAI",
    src: "/llm-providers/openai.png",
    mimeType: "image/png",
    size: 237007,
  },
];

const initialPromptPresets: PromptPreset[] = [];

const hiddenPromptPresetExamples: PromptPreset[] = [
  {
    id: "llm-provider-references",
    name: "LLM Providers",
    thumbnailIcon: { name: "bot", color: "#22c55e", version: 1 },
    referenceImages: llmProviderReferenceImages,
    prompt: `Use the attached AI LLM provider images as reference assets for the next prompt.

Place them only where they make sense for the requested composition, such as app icons, provider cards, model selectors, comparison grids, workflow nodes, integration diagrams, partner rows, or subtle interface references.

Treat the provider images as optional visual references, not mandatory decorations. Preserve brand recognizability, clean edges, and readable spacing. Do not invent new provider logos or force every attached provider into the result.

Follow the user's next guide first. Integrate whichever provider references improve the image, keep the layout balanced, and make the final result modern, polished, universal, and production-ready.`,
  },
  {
    id: "magier-universal",
    name: "Magier Universal",
    thumbnailIcon: { name: "shield-check", color: "#6965fd", version: 1 },
    prompt: `Edit the attached image into a Magier AI-branded version.

ABOUT MAGIER AI:
Magier AI is an AI security and privacy company that helps businesses use AI safely by protecting sensitive data, enforcing governance, and enabling secure AI adoption. The brand should feel modern, premium, intelligent, secure, and enterprise-ready.

VISUAL STYLE:
Use a LIGHT THEME whenever possible.
Create a bright, clean, premium look with soft backgrounds and subtle contrast.
Favor watered-down / softened versions of the Magier AI palette instead of overly saturated colors.

PRIMARY COLOR DIRECTION:
- #D2D5FE (soft base tone)
- #6965FD (accent, softened when needed)
- #FED046 (small highlight moments only)
- #FFFFFF (main background / spacing)

COLOR RULES:
- Do not force exact recoloring
- Do not force visual effects that are not present in the original image
- Preserve the original image's natural lighting, shading, shadows, gradients, reflections, textures, and realism
- If the original image is flat/minimal, keep it flat/minimal
- If the original image has premium effects, preserve and adapt them subtly
- Use softer tints of the palette for backgrounds, cards, surfaces, UI areas, and accents
- Supporting neutrals such as light gray, silver, subtle charcoal, or muted tones are allowed when they improve realism

LOGO RULE:
- Remove all existing logos, trademarks, watermarks, and branding
- If the original image has a logo placement area, keep that space clean and empty
- Do NOT generate or invent a Magier AI logo
- Leave clear space for a logo to be manually added later

COPY / TEXT RULES:
- Replace all text with original Magier AI-aligned copy
- Be creative with the copy based on the image layout, subject, mood, and marketing style
- Themes can include AI security, privacy, governance, trust, compliance, enterprise control, safe AI adoption, sensitive data protection
- Keep copy concise, premium, bold, and ad-ready
- Use APA-style title case:
capitalize first word, last word, and words with 5 or more letters

LAYOUT RULES:
- Preserve the original composition unless refinement improves balance
- Clean cluttered areas, improve spacing, hierarchy, and readability
- Keep the result polished, modern, and campaign-ready

OUTPUT GOAL:
Create a clean light-theme Magier AI campaign image with soft branded colors, natural styling based on the original image, creative copy, no fake logo, and an empty clean space where the logo can be manually added later.`,
  },
];

function PromptThumbnail({
  icon,
  size = "md",
}: {
  icon: PromptThumbnailIcon;
  size?: "sm" | "lg" | "md";
}) {
  const iconName: IconName = isPromptIconName(icon.name) ? icon.name : "file-text";
  const dim = "h-full w-full";
  const iconSize = size === "lg" ? 56 : size === "sm" ? 18 : 28;

  return (
    <span className={`${dim} relative grid place-items-center overflow-hidden bg-white/[0.055]`}>
      <span className="absolute inset-0 bg-black/28" />
      <DynamicIcon name={iconName} size={iconSize} color={icon.color} strokeWidth={2.1} className="relative z-10" />
    </span>
  );
}

const glassPanelClass =
  "border border-white/[0.085] bg-white/[0.045] shadow-[0_26px_90px_rgb(0_0_0_/_0.58),inset_0_1px_0_rgb(255_255_255_/_0.06)] backdrop-blur-xl";

const standaloneImageModels = getBrowserImageModels("standalone-generate");
const imageCountDescriptions: Record<number, string> = {
  1: "One image",
  2: "Two images",
  3: "Three images",
  4: "Four images",
  6: "Six images",
  8: "Eight images",
  10: "Ten images",
  12: "Twelve images",
  16: "Sixteen images",
};
const aspectDescriptions: Record<string, string> = {
  auto: "Match the input image, or use the model default.",
  "1:1": "Square social and product layout.",
  "9:16": "Vertical mobile story format.",
  "16:9": "Wide cinematic or presentation frame.",
  "3:4": "Portrait editorial frame.",
  "4:3": "Classic landscape frame.",
  "3:2": "Landscape photo frame.",
  "2:3": "Portrait print and editorial layout.",
  "5:4": "Compact landscape frame.",
  "4:5": "Compact portrait frame.",
  "21:9": "Ultra-wide cinematic composition.",
  "4:1": "Wide banner frame.",
  "1:4": "Tall banner frame.",
  "8:1": "Panoramic strip frame.",
  "1:8": "Vertical strip frame.",
};

interface SettingOption {
  label: string;
  value: string;
  description: string;
  preview?: string;
}

interface SettingDefinition {
  key: SettingKey;
  label: string;
  tooltip: string;
  description: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  options: SettingOption[];
}

function createSettingDefinitions(activeModelId: string, models: readonly BrowserImageModel[] = standaloneImageModels): SettingDefinition[] {
  const selectableModels = models;
  const activeModel = selectableModels.find((model) => model.legacyModelId === activeModelId)
    ?? standaloneImageModels.find((model) => model.legacyModelId === activeModelId)
    ?? standaloneImageModels[0];
  return [
  {
    key: "model",
    label: "Model",
    tooltip: "Generation model",
    description: "Choose the image generation model for this run.",
    icon: Sparkles,
    options: selectableModels.length
      ? selectableModels.map((model) => ({
          label: model.displayLabel,
          value: model.legacyModelId,
          description: model.description,
        }))
      : [{ label: "No active image models", value: "", description: "Add or enable provider credentials in Settings." }],
  },
  {
    key: "count",
    label: "Images",
    tooltip: "Images per run",
    description: `How many variations ${brand.name} should generate from one prompt.`,
    icon: Images,
    options: activeModel.featureCountPresets["standalone-generate"].map((count) => ({
      label: `${count}x`,
      value: String(count),
      description: imageCountDescriptions[count] ?? `${count} images`,
    })),
  },
  {
    key: "thinking",
    label: "Thinking",
    tooltip: "Image reasoning mode",
    description: "Controls how much reasoning the model uses before generating.",
    icon: BrainCircuit,
    options: (activeModel.reasoning.values.length ? activeModel.reasoning.values : ["provider-managed"]).map((value) => ({
      label: value.slice(0, 1).toUpperCase() + value.slice(1),
      value,
      description: value === "balanced" ? "Good default for quality and speed." : value === "fast" ? "Lower latency for quick drafts." : "More planning for complex brand directions.",
    })),
  },
  {
    key: "aspect",
    label: "Aspect",
    tooltip: "Canvas aspect ratio",
    description: "Choose the frame shape for generated images.",
    icon: RectangleHorizontal,
    options: activeModel.featureAspectRatios["standalone-generate"].map((value) => ({
      label: value === "auto" ? "Auto" : value,
      value,
      description: aspectDescriptions[value] ?? `Generate with a ${value} frame.`,
      preview: value === "auto" ? "1 / 1" : value.replace(":", " / "),
    })),
  },
  {
    key: "quality",
    label: "Size",
    tooltip: "Output size",
    description: "Choose a model-supported output size.",
    icon: SlidersHorizontal,
    options: activeModel.size.presets.map((preset) => ({
      label: preset.value === "1K" ? "Standard" : preset.value === "2K" ? "High" : preset.value === "4K" ? "Ultra" : preset.label,
      value: preset.value,
      description: preset.value === "1K" ? "Balanced everyday generation size." : preset.value === "2K" ? "Sharper output for design handoff." : "Highest detail target where supported.",
    })),
  },
  {
    key: "providerQuality",
    label: "Quality",
    tooltip: "Provider quality",
    description: "Choose a quality level supported by the selected model.",
    icon: SlidersHorizontal,
    options: (activeModel.quality.values.length ? activeModel.quality.values : ["auto"]).map((value) => ({
      label: value.slice(0, 1).toUpperCase() + value.slice(1),
      value,
      description: value === "auto" ? "Let the provider choose the quality level." : `${value} provider quality.`,
    })),
  },
  {
    key: "background",
    label: "Background",
    tooltip: "Image background",
    description: "Choose a background mode supported by the selected model.",
    icon: ImageIcon,
    options: activeModel.background.values.map((value) => ({
      label: value.slice(0, 1).toUpperCase() + value.slice(1),
      value,
      description: value === "auto" ? "Let the model choose." : `Request a ${value} background.`,
    })),
  },
  ];
}

const defaultSettings: Record<SettingKey, string> = {
  model: standaloneImageModels[0].legacyModelId,
  count: String(standaloneImageModels[0].count.default),
  thinking: standaloneImageModels[0].reasoning.default ?? "balanced",
  aspect: standaloneImageModels[0].size.defaultAspectRatio,
  quality: standaloneImageModels[0].size.defaultSize,
  providerQuality: standaloneImageModels[0].quality.default ?? "auto",
  background: standaloneImageModels[0].background.default,
};

const settingBadges: Record<SettingKey, Record<string, string>> = {
  model: Object.fromEntries(standaloneImageModels.map((model) => [model.legacyModelId, model.badge])),
  count: {
    "1": "1x",
    "2": "2x",
    "3": "3x",
    "4": "4x",
    "6": "6x",
    "8": "8x",
    "10": "10x",
    "12": "12x",
    "16": "16x",
  },
  thinking: {
    balanced: "B",
    fast: "F",
    deep: "D",
    "provider-managed": "Auto",
  },
  aspect: {
    auto: "Auto",
    "1:1": "1:1",
    "9:16": "9:16",
    "16:9": "16:9",
    "3:4": "3:4",
    "4:3": "4:3",
    "3:2": "3:2",
    "2:3": "2:3",
    "5:4": "5:4",
    "4:5": "4:5",
    "21:9": "21:9",
    "4:1": "4:1",
    "1:4": "1:4",
    "8:1": "8:1",
    "1:8": "1:8",
  },
  quality: {
    "1K": "1K",
    "2K": "2K",
    "4K": "4K",
  },
  providerQuality: { auto: "Auto", low: "Low", medium: "Med", high: "High" },
  background: { auto: "Auto", opaque: "Solid", transparent: "Alpha" },
};

const railButtonClass =
  "relative grid h-11 w-11 place-items-center rounded-xl text-white transition hover:bg-white/[0.08]";

const generationTransition = {
  duration: 0.62,
  ease: [0.22, 1, 0.36, 1],
} as const;

const loadingPhrases = [
  "Reading prompt",
  "Removing backdrop",
  "Composing variation",
  "Rendering image",
];

function GenerationLoading({ phrase }: { phrase: string }) {
  return (
    <div className="absolute inset-0 grid place-items-center overflow-hidden bg-black/72">
      <motion.div
        className="absolute inset-y-0 w-1/3 bg-[linear-gradient(90deg,transparent,rgb(255_255_255_/_0.16),transparent)] blur-xl"
        animate={{ x: ["-150%", "350%"] }}
        transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
      />
      <div className="relative z-10 grid justify-items-center gap-3 text-center">
        <motion.span
          animate={{ rotate: 360 }}
          transition={{ duration: 1.1, repeat: Infinity, ease: "linear" }}
          className="grid h-11 w-11 place-items-center rounded-xl border border-white/[0.12] bg-white/[0.06] text-accent"
        >
          <Loader2 size={21} />
        </motion.span>
        <motion.span
          key={phrase}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-[13px] font-extrabold text-white"
        >
          {phrase}
        </motion.span>
      </div>
    </div>
  );
}

function GeneratedImageCollage({
  images,
  focusedImage,
  onFocusImage,
  onClearFocus,
}: {
  images: GeneratedImage[];
  focusedImage: GeneratedImage | null;
  onFocusImage: (image: GeneratedImage) => void;
  onClearFocus: () => void;
}) {
  if (focusedImage) {
    return (
      <div className="relative grid h-full min-h-[360px] grid-rows-[1fr_auto] overflow-hidden px-4 pb-4 pt-12">
        <button
          className="absolute left-4 top-14 z-20 grid h-10 w-10 place-items-center rounded-lg border border-white/[0.1] bg-black/58 text-white/70 backdrop-blur-xl transition hover:bg-white/[0.08] hover:text-white"
          type="button"
          aria-label="Return to generated image collage"
          onClick={onClearFocus}
        >
          <Images size={17} />
        </button>
        <a
          className="absolute right-4 top-14 z-20 grid h-9 w-9 place-items-center rounded-lg border border-white/[0.1] bg-black/58 text-white/70 backdrop-blur-xl transition hover:bg-white/[0.08] hover:text-white"
          href={focusedImage.dataUrl}
          download={`${brand.slug}-${focusedImage.variant}.png`}
          aria-label="Download focused image"
        >
          <Download size={16} />
        </a>

        <motion.button
          key={focusedImage.id}
          className="grid min-h-0 place-items-center"
          type="button"
          initial={{ opacity: 0, scale: 0.94, filter: "blur(8px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 0.98, filter: "blur(8px)" }}
          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          onClick={onClearFocus}
          aria-label="Return to generated collage"
        >
          <img
            className="max-h-[calc(min(68svh,760px)-128px)] max-w-full object-contain shadow-[0_30px_120px_rgb(0_0_0_/_0.72)]"
            src={focusedImage.dataUrl}
            alt=""
          />
        </motion.button>

        {images.length > 1 && (
          <div className="mx-auto mt-3 flex max-w-full gap-2 overflow-x-auto rounded-xl border border-white/[0.08] bg-black/42 p-2 backdrop-blur-xl [scrollbar-color:rgb(255_255_255_/_0.24)_transparent]">
            {images.map((image) => (
              <button
                key={image.id}
                className={`h-14 w-20 shrink-0 overflow-hidden rounded-lg border transition ${
                  image.id === focusedImage.id
                    ? "border-white/72 opacity-100"
                    : "border-white/[0.08] opacity-58 hover:opacity-100"
                }`}
                type="button"
                aria-label={`Focus variation ${image.variant}`}
                onClick={() => onFocusImage(image)}
              >
                <img className="h-full w-full object-cover" src={image.dataUrl} alt="" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const gridFrameClass =
    images.length === 1
      ? "max-w-[min(94%,920px)] grid-cols-1"
      : images.length === 2
        ? "max-w-[min(94%,1080px)] grid-cols-1 sm:grid-cols-2"
        : images.length === 3
          ? "max-w-[min(94%,1180px)] grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"
          : images.length <= 6
            ? "max-w-[min(94%,1240px)] grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"
            : "max-w-[min(94%,1320px)] grid-cols-2 sm:grid-cols-3 xl:grid-cols-4";

  return (
    <div className="grid h-full min-h-[360px] overflow-y-auto px-5 pb-5 pt-14 [scrollbar-color:rgb(255_255_255_/_0.24)_transparent]">
      <div className={`m-auto grid w-full ${gridFrameClass} gap-2`}>
        {images.map((image, index) => (
          <motion.div
            key={image.id}
            className="group relative min-h-0 bg-transparent p-0 transition"
            initial={{ opacity: 0, scale: 0.86, filter: "blur(10px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            transition={{ duration: 0.34, delay: index * 0.035, ease: [0.22, 1, 0.36, 1] }}
            whileHover={{ scale: 1.018, zIndex: 30 }}
          >
            <button
              className="block h-full w-full cursor-zoom-in bg-black/16 p-0 transition group-hover:bg-white/[0.03] group-focus-within:bg-white/[0.03]"
              type="button"
              aria-label={`Focus generated image ${image.variant}`}
              onClick={() => onFocusImage(image)}
            >
              <img
                className="block max-h-[min(34svh,300px)] w-full object-contain shadow-[0_18px_50px_rgb(0_0_0_/_0.45)]"
                src={image.dataUrl}
                alt=""
              />
            </button>
            <a
              className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-lg border border-white/[0.12] bg-black/64 text-white/72 opacity-0 backdrop-blur-xl transition group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-white/[0.1] hover:text-white"
              href={image.dataUrl}
              download={`${brand.slug}-${image.variant}.png`}
              aria-label={`Download generated image ${image.variant}`}
              onClick={(event) => event.stopPropagation()}
            >
              <Download size={16} />
            </a>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

function getNextGeneratedPanelMode(mode: GeneratedPanelMode): GeneratedPanelMode {
  if (mode === "split") return "generated-focus";
  if (mode === "generated-focus") return "source-focus";
  return "split";
}

function SourcePanelContent({ prompt, images }: { prompt: string; images: ReferenceImage[] }) {
  const hasPrompt = prompt.trim().length > 0;
  const sourceGridClass =
    images.length <= 1
      ? "grid-cols-1"
      : images.length <= 4
        ? "grid-cols-1 min-[520px]:grid-cols-2"
        : "grid-cols-1 min-[520px]:grid-cols-2 min-[1180px]:grid-cols-3";

  if (images.length === 0) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center p-8">
        <p className="max-h-[420px] overflow-y-auto whitespace-pre-wrap text-left text-[15px] font-semibold leading-7 text-white/78 [scrollbar-color:rgb(255_255_255_/_0.24)_transparent]">
          {prompt || "Prompt will appear here."}
        </p>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto px-4 pb-4 pt-14 [scrollbar-color:rgb(255_255_255_/_0.24)_transparent]">
      {hasPrompt && (
        <div className="mb-3 border border-white/[0.08] bg-black/30 p-3 text-left text-[12px] font-semibold leading-5 text-white/64">
          <p className="whitespace-pre-wrap">{prompt}</p>
        </div>
      )}

      <div className={`grid ${sourceGridClass} m-auto w-full max-w-[980px] gap-2`}>
        {images.map((image, index) => (
          <div
            key={`${image.name}-${image.size}-${index}`}
            className="grid min-h-[132px] place-items-center bg-black/24 p-1"
            title={`${image.name} (${formatBytes(image.size)})`}
          >
            {image.mimeType === "image/heic" || image.mimeType === "image/heif" ? (
              <span className="px-4 text-center text-[12px] font-bold text-white/62">
                {image.name}
              </span>
            ) : (
              <img
                className="max-h-[min(26svh,240px)] w-full object-contain"
                src={image.dataUrl}
                alt={image.name}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function GenerationWorkspace({
  run,
  isGenerating,
  loadingPhrase,
  error,
  panelMode,
  onPanelModeChange,
}: {
  run: GenerationRun | null;
  isGenerating: boolean;
  loadingPhrase: string;
  error: string | null;
  panelMode: GeneratedPanelMode;
  onPanelModeChange: (mode: GeneratedPanelMode) => void;
}) {
  const [focusedGeneratedImageId, setFocusedGeneratedImageId] = useState<string | null>(null);
  const primaryImage = run?.images[0] ?? null;
  const sourceImages = run?.referenceImages ?? [];
  const focusedGeneratedImage =
    run?.images.find((image) => image.id === focusedGeneratedImageId) ?? null;
  const nextPanelMode = getNextGeneratedPanelMode(panelMode);
  const NextPanelModeIcon =
    nextPanelMode === "generated-focus"
      ? PanelRightOpen
      : nextPanelMode === "source-focus"
        ? PanelLeftOpen
        : Columns2;
  const workspaceGridClass =
    panelMode === "generated-focus"
      ? "lg:grid-cols-[minmax(220px,0.42fr)_minmax(0,1fr)]"
      : panelMode === "source-focus"
        ? "lg:grid-cols-[minmax(0,1fr)_minmax(240px,0.42fr)]"
        : "lg:grid-cols-[minmax(280px,1fr)_minmax(0,1fr)]";
  const nextPanelModeLabel =
    nextPanelMode === "generated-focus"
      ? "Focus generated"
      : nextPanelMode === "source-focus"
        ? "Focus source"
        : "Equal split";

  useEffect(() => {
    if (!focusedGeneratedImageId) return;
    if (run?.images.some((image) => image.id === focusedGeneratedImageId)) return;
    setFocusedGeneratedImageId(null);
  }, [focusedGeneratedImageId, run?.images]);

  return (
    <motion.div className="w-full max-w-[1560px] pb-28" layout>
      <motion.div
        layout
        transition={{ layout: { duration: 0.48, ease: [0.22, 1, 0.36, 1] } }}
        className={`grid h-[min(68svh,760px)] min-h-[420px] overflow-hidden rounded-xl border border-white/[0.1] bg-black/46 shadow-[0_28px_110px_rgb(0_0_0_/_0.58),inset_0_1px_0_rgb(255_255_255_/_0.07)] backdrop-blur-2xl ${workspaceGridClass}`}
      >
        <motion.section
          key="source-panel"
          layout
          animate={{
            scale: panelMode === "source-focus" ? 1.012 : panelMode === "generated-focus" ? 0.975 : 1,
            opacity: panelMode === "generated-focus" ? 0.9 : 1,
            filter: panelMode === "generated-focus" ? "saturate(0.82)" : "saturate(1)",
          }}
          transition={{ duration: 0.46, ease: [0.22, 1, 0.36, 1] }}
          className="relative min-h-0 border-b border-white/[0.08] bg-white/[0.035] lg:border-b-0 lg:border-r"
        >
          <div className="absolute left-4 top-4 z-10 rounded-md border border-white/[0.1] bg-black/62 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] text-white/68">
            Source
          </div>
          <SourcePanelContent prompt={run?.prompt ?? ""} images={sourceImages} />
        </motion.section>

        <motion.section
          layout
          animate={{
            scale: panelMode === "generated-focus" ? 1.012 : panelMode === "source-focus" ? 0.975 : 1,
            opacity: panelMode === "source-focus" ? 0.9 : 1,
            filter: panelMode === "source-focus" ? "saturate(0.82)" : "saturate(1)",
          }}
          transition={{ duration: 0.46, ease: [0.22, 1, 0.36, 1] }}
          className="relative min-h-0 overflow-hidden bg-[#0b0b0b]"
        >
          <div className="absolute left-4 top-4 z-20 rounded-md border border-white/[0.1] bg-black/62 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] text-white/68">
            Generated
          </div>
          <div className="absolute right-3 top-3 z-30 rounded-lg border border-white/[0.08] bg-black/54 p-1 backdrop-blur-xl">
            <button
              className="inline-flex h-8 items-center gap-2 rounded-md px-2 text-[10px] font-black uppercase tracking-[0.06em] text-white/62 transition hover:bg-white/[0.08] hover:text-white"
              type="button"
              aria-label={`Switch layout: ${nextPanelModeLabel}`}
              title={nextPanelModeLabel}
              onClick={() => onPanelModeChange(nextPanelMode)}
            >
              <NextPanelModeIcon size={15} />
              <span className="hidden sm:inline">{nextPanelModeLabel}</span>
            </button>
          </div>

          <AnimatePresence mode="wait">
            {isGenerating && (
              <motion.div
                key="loading"
                className="absolute inset-0"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.04 }}
                transition={{ duration: 0.28, ease: "easeOut" }}
              >
                <GenerationLoading phrase={loadingPhrase} />
              </motion.div>
            )}
          </AnimatePresence>

          {!isGenerating && error && (
            <div className="grid h-full min-h-[360px] place-items-center p-8 text-center">
              <p className="max-w-[56ch] rounded-xl border border-red-400/20 bg-red-500/10 p-4 text-[13px] font-semibold leading-5 text-red-100">
                {error}
              </p>
            </div>
          )}

          {!isGenerating && !error && run?.images.length ? (
            <GeneratedImageCollage
              images={run.images}
              focusedImage={focusedGeneratedImage}
              onFocusImage={(image) => setFocusedGeneratedImageId(image.id)}
              onClearFocus={() => setFocusedGeneratedImageId(null)}
            />
          ) : null}

          {!isGenerating && !error && !primaryImage && (
            <div className="grid h-full min-h-[360px] place-items-center text-[13px] font-semibold text-white/46">
              Waiting for output
            </div>
          )}
        </motion.section>
      </motion.div>

      {run?.warnings.length ? (
        <p className="mt-3 text-left text-[11px] font-semibold leading-5 text-yellow-100/72">
          {run.warnings.join(" ")}
        </p>
      ) : null}
    </motion.div>
  );
}

function GateDialogModal({
  dialog,
  onCancel,
  onConfirm,
}: {
  dialog: GateDialog;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const Icon =
    dialog.icon === "signin"
      ? LogIn
      : dialog.icon === "model"
        ? KeyRound
        : dialog.icon === "drive"
          ? HardDrive
          : dialog.icon === "warning"
            ? TriangleAlert
            : Sparkles;
  const isWarning = dialog.variant === "warning";

  return (
    <div className="fixed inset-0 z-[90] grid place-items-center overflow-hidden bg-black/58 px-4 backdrop-blur-xl">
      <div
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_12%,rgb(255_255_255_/_0.07),transparent_30%),radial-gradient(circle_at_54%_0%,rgb(59_130_246_/_0.09),transparent_25%)]"
        aria-hidden="true"
      />
      <motion.section
        className="relative w-[min(560px,calc(100vw-28px))] overflow-hidden rounded-2xl border border-white/[0.11] bg-black/42 text-white shadow-[0_34px_150px_rgb(0_0_0_/_0.72),inset_0_1px_0_rgb(255_255_255_/_0.055)] backdrop-blur-2xl"
        initial={{ opacity: 0, y: 18, scale: 0.96, filter: "blur(8px)" }}
        animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
        exit={{ opacity: 0, y: 10, scale: 0.98, filter: "blur(8px)" }}
        transition={{ duration: 0.22, ease: "easeOut" }}
      >
        <button
          className="absolute right-4 top-4 z-10 grid h-9 w-9 place-items-center rounded-xl text-white/42 transition hover:bg-white/[0.08] hover:text-white"
          type="button"
          onClick={onCancel}
          aria-label="Close dialog"
        >
          <X size={18} />
        </button>
        <div className="p-6 pb-7">
          <div
            className={`mb-7 grid h-14 w-14 place-items-center rounded-2xl border shadow-[inset_0_1px_0_rgb(255_255_255_/_0.12)] ${
              isWarning
                ? "border-yellow-200/20 bg-yellow-300/12 text-yellow-100"
                : "border-accent/28 bg-accent/14 text-blue-100"
            }`}
          >
            <Icon size={22} />
          </div>
          <h2 className="m-0 max-w-[440px] text-[clamp(34px,4.8vw,56px)] font-light leading-none tracking-normal text-white">
            {dialog.title}
          </h2>
          <p className="m-0 mt-4 max-w-[48ch] text-[15px] font-normal leading-6 text-white/52">
            {dialog.description}
          </p>
        </div>
        <div className="grid gap-3 border-t border-white/[0.08] bg-black/20 p-4 sm:grid-cols-2">
          {dialog.allowCancel !== false ? (
            <button
              className="h-12 rounded-xl border border-white/[0.1] bg-white/[0.045] px-4 text-[14px] font-semibold text-white/66 transition hover:bg-white/[0.08] hover:text-white"
              type="button"
              onClick={onCancel}
            >
              {dialog.cancelLabel ?? "Cancel"}
            </button>
          ) : null}
          {dialog.href ? (
            <Link
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-semibold text-white shadow-[0_16px_44px_rgb(59_130_246_/_0.22)] transition hover:bg-accent-hover"
              href={dialog.href}
              onClick={onCancel}
            >
              {dialog.confirmLabel}
            </Link>
          ) : (
            <button
              className="h-12 rounded-xl bg-accent px-4 text-[14px] font-semibold text-white shadow-[0_16px_44px_rgb(59_130_246_/_0.22)] transition hover:bg-accent-hover"
              type="button"
              onClick={onConfirm}
            >
              {dialog.confirmLabel}
            </button>
          )}
        </div>
      </motion.section>
    </div>
  );
}

function SubmitGlyph({ isGenerating }: { isGenerating: boolean }) {
  return (
    <motion.span
      className="grid h-5 w-5 place-items-center"
      initial={false}
      animate={isGenerating ? { scale: [1, 0.88, 1], opacity: [1, 0.72, 1] } : { scale: 1, opacity: 1 }}
      transition={isGenerating ? { duration: 0.9, repeat: Infinity, ease: "easeInOut" } : generationTransition}
    >
      {isGenerating ? (
        <span className="grid h-4 w-4 place-items-center rounded-[4px] border-2 border-white/86 bg-white/10 shadow-[0_0_18px_rgb(255_255_255_/_0.22)]" />
      ) : (
        <Send size={15} />
      )}
    </motion.span>
  );
}

function PromptLibrarySkeleton() {
  return (
    <div className="grid gap-1.5 p-1" aria-label="Loading saved prompts">
      {[0, 1, 2].map((item) => (
        <div
          key={item}
          className="grid grid-cols-[44px_minmax(0,1fr)] gap-2 rounded-xl border border-white/[0.06] bg-white/[0.035] p-1.5"
        >
          <span className="relative h-11 w-11 overflow-hidden rounded-lg bg-white/[0.055] before:block before:h-full before:w-1/2 before:animate-[provider-shimmer_1.35s_ease-in-out_infinite] before:bg-gradient-to-r before:from-transparent before:via-white/[0.12] before:to-transparent" />
          <span className="grid content-center gap-2">
            <span className="relative h-3 w-3/4 overflow-hidden rounded-full bg-white/[0.055] before:block before:h-full before:w-1/2 before:animate-[provider-shimmer_1.35s_ease-in-out_infinite] before:bg-gradient-to-r before:from-transparent before:via-white/[0.12] before:to-transparent" />
            <span className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/[0.04] before:block before:h-full before:w-1/2 before:animate-[provider-shimmer_1.35s_ease-in-out_infinite] before:bg-gradient-to-r before:from-transparent before:via-white/[0.1] before:to-transparent" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function GeneratePage({ localEnabled = false, connectOwnerId }: { localEnabled?: boolean; connectOwnerId?:string } = {}) {
  const [connectSource,setConnectSource]=useState(false);
  const [connectBusy,setConnectBusy]=useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [modelSelectionBusy, setModelSelectionBusy] = useState(false);
  const [requestedLocalProfile, setRequestedLocalProfile] = useState<LocalProfile>();
  const [displayedLocalProfile, setDisplayedLocalProfile] = useState<LocalProfile>();
  const [localSource, setLocalSource] = useState(false);
  const [localSwitchError, setLocalSwitchError] = useState<string | null>(null);
  useEffect(() => {
    if (localEnabled) {
      const requested = new URLSearchParams(window.location.search).get("source");
      setLocalSource(requested === "local" || (requested !== "cloud" && sessionStorage.getItem("kavero-local-source") === "local"));
      if (requested === "local") sessionStorage.removeItem("kavero-connect-source");
    }
    if(connectOwnerId&&sessionStorage.getItem("kavero-connect-source")==="computer"){setConnectSource(true);setLocalSource(false);}
  }, [localEnabled,connectOwnerId]);
  const modelProvider = useModelProviderSettings();
  const libraryOwner = useLibraryOwner();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeSetting, setActiveSetting] = useState<SettingKey>("aspect");
  const [settings, setSettings] = useState<Record<SettingKey, string>>(defaultSettings);
  const [promptText, setPromptText] = useState("");
  const availableLocalModels = useAvailableLocalModels(localEnabled);
  const localRuntime = useLocalGeneration({prompt:promptText,onPromptChange:setPromptText,requestedProfile:requestedLocalProfile,centralized:true,enabled:localSource&&localEnabled,onSelectedModelChange:setDisplayedLocalProfile,onBusyChange:setLocalBusy});
  const localRun = useMemo(()=>localWorkspaceRun(localRuntime),[localRuntime.job?.id,localRuntime.job?.createdAt,localRuntime.model?.profile,localRuntime.imageURL,localRuntime.requestPrompt]);
  const [promptBeforeRefineReplacement, setPromptBeforeRefineReplacement] = useState<string | null>(null);
  const [promptRefiner, setPromptRefiner] = useState<PromptRefinerState>({ status: "idle", answers: [] });
  const [referenceImages, setReferenceImages] = useState<ReferenceImage[]>([]);
  const [sequenceImportOpen, setSequenceImportOpen] = useState(false);
  const [isDraggingReference, setIsDraggingReference] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>("idle");
  const [uploadMessage, setUploadMessage] = useState("");
  const [cloudRun, setActiveRun] = useState<GenerationRun | null>(null);
  const [generationHistory, setGenerationHistory] = useState<GenerationRun[]>([]);
  const saveRecovery = useSaveRecovery(!localSource && !connectSource, cloudRun, next => {
    setActiveRun(next);
    setGenerationHistory(current => next ? current.map(item => item.id === next.id ? next : item) : []);
  });
  const submissions = useGenerationSubmissions(!localSource && !connectSource ? saveRecovery.owner : null, saveRecovery.isCurrentOwner, run => {
    setActiveRun(run);
    setGenerationHistory(current => [run, ...current.filter(item => item.id !== run.id)].slice(0, 10));
  });
  const activeRun = localSource ? localRun : (cloudRun?.ownerId && cloudRun.ownerId !== saveRecovery.owner) || (cloudRun?.saveRecovery && cloudRun.saveRecovery.ownerId !== saveRecovery.owner) ? null : cloudRun;
  const [cloudGenerating, setIsGenerating] = useState(false);
  const isGenerating = localSource ? localRuntime.pending : cloudGenerating;
  const [cloudGenerationError, setCloudGenerationError] = useState<string | null>(null);
  const setGenerationError = useCallback((value:string|null)=>{if(localSource)localRuntime.setError(value);else setCloudGenerationError(value);},[localSource,localRuntime.setError]);
  const generationError = localSource ? (localRun ? null : localRuntime.error) : cloudGenerationError;
  const [sequenceEnabled, setSequenceEnabled] = useState(false);
  const [sequencePlannerState, setSequencePlannerState] = useState<SequencePlannerViewState>({ status: "idle" });
  const [sequencePlannerCalls, setSequencePlannerCalls] = useState(0);
  const [sequenceExecution, setSequenceExecution] = useState<SequenceExecutionViewState>({ status: "idle" });
  const sequenceCancelRequestedRef = useRef(false);
  const sequenceRestoreStartedRef = useRef(false);
  const sequencePlanRevisionRef = useRef(0);
  const [sequenceReferenceRoles, setSequenceReferenceRoles] = useState<Record<string, SequenceReferenceRole>>({});
  const [requestedFocusedImageId, setRequestedFocusedImageId] = useState<string | null>(null);
  const [isComposerRaised, setIsComposerRaised] = useState(false);
  const [loadingStep, setLoadingStep] = useState(0);
  const [promptSearch, setPromptSearch] = useState("");
  const [promptListLoading, setPromptListLoading] = useState(true);
  const [loadingMorePrompts, setLoadingMorePrompts] = useState(false);
  const [nextPromptCursor, setNextPromptCursor] = useState<string | null>(null);
  const [promptListError, setPromptListError] = useState<string | null>(null);
  const [promptListReload, setPromptListReload] = useState(0);
  const promptListEpochRef = useRef(0);
  const promptListBusyRef = useRef(false);
  const [promptIconSearch, setPromptIconSearch] = useState("");
  const [storedPromptPresets, setPromptPresets] = useState<PromptPreset[]>(initialPromptPresets);
  const [promptPresetsOwner, setPromptPresetsOwner] = useState<string | null | undefined>();
  const promptPresets = promptPresetsOwner === libraryOwner.ownerId ? storedPromptPresets : initialPromptPresets;
  const [promptLibraryStatus, setPromptLibraryStatus] = useState<"idle" | "loading" | "saving" | "error">("idle");
  const [promptLibraryMessage, setPromptLibraryMessage] = useState("");
  const [promptDialogMode, setPromptDialogMode] = useState<"create" | "edit" | "preview" | null>(null);
  const [previewReference, setPreviewReference] = useState<ReferenceImage | null>(null);
  const [activePromptId, setActivePromptId] = useState<string | null>(null);
  const activePromptIdRef = useRef(activePromptId);
  activePromptIdRef.current = activePromptId;
  const promptActionRef = useRef(0);
  const promptLoadsRef = useRef(new Map<string, Promise<PromptPreset>>());
  const originalPromptReferencesRef = useRef<PresetReferenceImage[] | undefined>(undefined);
  const [promptIconPanelOpen, setPromptIconPanelOpen] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState<PromptPreset>({
    id: "",
    name: "",
    thumbnailIcon: DEFAULT_PROMPT_ICON,
    prompt: "",
    referenceImages: [],
  });
  const latestPromptDraftRef = useRef(draftPrompt);
  latestPromptDraftRef.current = draftPrompt;
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspaceStatusResponse | null>(null);
  const [gateDialog, setGateDialog] = useState<GateDialog | null>(null);
  const gateDialogResolverRef = useRef<((value: boolean) => void) | null>(null);
  const referenceFileInputRef = useRef<HTMLInputElement>(null);
  const sequenceImportButtonRef = useRef<HTMLButtonElement>(null);

  const activeImageModels = modelProvider.activeModels("imageGeneration")
    .map((model) => getBrowserImageModelByAlias(model.modelAlias))
    .filter((model): model is BrowserImageModel => Boolean(model));
  const activeChatModels = modelProvider.activeModels("chatOrchestration");
  const settingDefinitions = createSettingDefinitions(settings.model, activeImageModels);
  const railSettingDefinitions = (localSource ? [] : settingDefinitions).filter((definition) => definition.key !== "model");
  const currentDefinition =
    settingDefinitions.find((definition) => definition.key === activeSetting) ?? settingDefinitions[0];
  const CurrentSettingIcon = currentDefinition.icon;

  const getSelectedOption = (definition: SettingDefinition) =>
    definition.options.find((option) => option.value === settings[definition.key]) ?? definition.options[0];

  const filteredPrompts = promptPresets.filter((preset) => {
    const query = promptSearch.trim().toLowerCase();
    if (!query) return true;
    return (
      preset.name.toLowerCase().includes(query) ||
      preset.prompt.toLowerCase().includes(query)
    );
  });

  const activePrompt = promptPresets.find((preset) => preset.id === activePromptId) ?? null;
  const filteredPromptIcons = promptIconNames
    .filter((name) => {
      const query = promptIconSearch.trim().toLowerCase();
      if (!query) return true;
      return name.includes(query);
    })
    .slice(0, 80);
  const activeModelOption =
    settingDefinitions[0].options.find((option) => option.value === settings.model) ??
    settingDefinitions[0].options[0];
  const loadingPhrase = loadingPhrases[loadingStep % loadingPhrases.length];
  const generationActive = Boolean(activeRun || isGenerating || generationError || (localSource && localRuntime.retained));
  const activeModel = settings.model as ModelId;
  const activeModelMetadata = getBrowserImageModelByLegacyId(activeModel);
  const modelReferenceImageLimit = activeModelMetadata?.maximumReferenceImages ?? 0;
  const referenceImageLimit = sequenceEnabled
    ? Math.min(modelReferenceImageLimit, 8)
    : modelReferenceImageLimit;
  const supportsReferenceImages = !localSource && (activeModelMetadata?.supportsReferenceEditing ?? false);
  const hasReferencePanel = referenceImages.length > 0 || Boolean(uploadMessage);
  const hasPromptRefinerPanel = !localSource && promptRefiner.status !== "idle";
  const hasComposerTopPanel = hasReferencePanel || hasPromptRefinerPanel || (localSource && promptText.length > 1000);
  const composerHasDraft = promptText.trim().length > 0 || referenceImages.length > 0;
  const isPromptComposerCollapsed = generationActive && !isComposerRaised && !composerHasDraft;
  const activeIterationRootId = activeRun?.iterationRootId ?? activeRun?.id ?? null;
  const activeIterationRuns = activeIterationRootId
    ? generationHistory
        .filter((run) => (run.iterationRootId ?? run.id) === activeIterationRootId)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    : [];
  const selectedChatModel = modelProvider.settings?.catalog.find((model) =>
    model.modelAlias === modelProvider.settings?.selected.chatOrchestrationModelAlias,
  );
  const sequencePlannerEligible = Boolean(
    selectedChatModel?.availability.active && selectedChatModel.capabilities.sequencePlanner.eligible,
  );
  const sequenceReferences: SequencePlannerReferenceInput[] = referenceImages.map((image, index) => {
    const id = getSequenceReferenceId(image, index);
    return {
      id,
      label: image.name,
      role: sequenceReferenceRoles[id] ?? "frame-specific",
      dataUrl: image.dataUrl,
      mimeType: image.mimeType,
      byteSize: image.size,
    };
  });
  const showSequenceSuggestion = !sequenceEnabled && shouldSuggestSequence(promptText);

  function invalidateSequenceApproval() {
    setSequenceExecution({ status: "idle" });
    sequenceCancelRequestedRef.current = false;
    setSequencePlannerState((current) => {
      if (current.status !== "review") return current;
      return { ...current, approved: false, revision: nextSequencePlanRevision() };
    });
  }

  function nextSequencePlanRevision() {
    sequencePlanRevisionRef.current += 1;
    return sequencePlanRevisionRef.current;
  }

  function discardSequencePlan() {
    setSequenceExecution({ status: "idle" });
    sequenceCancelRequestedRef.current = false;
    setSequencePlannerState((current) => current.status === "review" || current.status === "error" ? { status: "idle" } : current);
  }

  function setSequenceMode(enabled: boolean) {
    setSequenceImportOpen(false);
    setSequenceEnabled(enabled);
    setSequencePlannerState({ status: "idle" });
    setSequencePlannerCalls(0);
    setSequenceExecution({ status: "idle" });
    sequenceCancelRequestedRef.current = false;
    sequencePlanRevisionRef.current = 0;
    setGenerationError(null);
    if (!enabled) setSequenceReferenceRoles({});
  }

  async function loadWorkspaceStatus() {
    try {
      const response = await fetch("/api/workspace/status");
      if (!response.ok) return null;
      const payload = (await response.json()) as WorkspaceStatusResponse;
      setWorkspaceStatus(payload);
      return payload;
    } catch {
      return null;
    }
  }

  function openGateDialog(dialog: GateDialog) {
    setGateDialog(dialog);
    return new Promise<boolean>((resolve) => {
      gateDialogResolverRef.current = resolve;
    });
  }

  function resolveGateDialog(value: boolean) {
    gateDialogResolverRef.current?.(value);
    gateDialogResolverRef.current = null;
    setGateDialog(null);
  }

  async function requireSignedIn(status = workspaceStatus) {
    if (status?.authenticated) return true;

    return openGateDialog({
      title: "Sign in required",
      description: "Sign in to generate images, save prompt templates, and keep your Gallery history.",
      confirmLabel: "Sign in",
      href: "/auth/login?next=/generate",
      cancelLabel: "Stay here",
      icon: "signin",
    });
  }

  async function requireGeminiKey(status = workspaceStatus) {
    if (!shouldBlockImageGenerationForMissingGeminiKey(status)) return true;

    await openImageModelKeyDialog();

    return false;
  }

  function openImageModelKeyDialog() {
    return openGateDialog({
      title: "Connect image model",
      description: "Add your image generation model API key before generating images.",
      confirmLabel: "Add API key",
      href: "/settings/models?source=cloud",
      cancelLabel: "Cancel",
      icon: "model",
    });
  }

  const handlePromptTextChange = (value: string) => {
    setPromptText(value);
    discardSequencePlan();
    setPromptBeforeRefineReplacement(null);
    if (generationActive && value.trim()) {
      setIsComposerRaised(true);
    }
  };

  useEffect(() => {
    if (!isGenerating) {
      setLoadingStep(0);
      return;
    }

    const interval = window.setInterval(() => {
      setLoadingStep((current) => current + 1);
    }, 1400);

    return () => window.clearInterval(interval);
  }, [isGenerating]);

  useEffect(() => {
    void loadWorkspaceStatus();
  }, []);

  useEffect(() => {
    if (localSource || sequenceRestoreStartedRef.current || !modelProvider.settings || !workspaceStatus?.authenticated) return;
    const selectedImage = getBrowserImageModelByAlias(modelProvider.settings.selected.imageGenerationModelAlias);
    if (selectedImage && settings.model !== selectedImage.legacyModelId) return;
    sequenceRestoreStartedRef.current = true;
    const sequenceId = getRecentSequenceId();
    if (!sequenceId) return;
    let active = true;
    void (async () => {
      try {
        const response = await fetch(`/api/sequence/runs?id=${encodeURIComponent(sequenceId)}`);
        if (!response.ok) { if (response.status === 404) clearRecentSequenceId(sequenceId); return; }
        const payload = await response.json() as { sequence?: SequencePersistenceRecord };
        const record = payload.sequence;
        const plan = record?.planRevisions.find((revision) => revision.id === record.execution.activePlanRevisionId);
        if (!record || !plan || !active) return;
        const sources = await loadSequenceLocalSources(record.id, plan).catch(() => null);
        if (!active) return;
        const draft: SequencePlanDraft = {
          title: plan.title, sequenceType: plan.sequenceType, countRationale: plan.countRationale,
          sharedRules: plan.sharedRules, warnings: [...plan.warnings], assumptions: [...plan.assumptions],
          frames: plan.frames.map((frame) => ({
            id: frame.id, purpose: frame.purpose, prompt: frame.prompt,
            referenceIds: [...frame.referenceIds], dependencies: frame.dependencies.map((dependency) => dependency.frameId),
          })),
        };
        const visuals: Record<string, SequenceExecutionVisual> = {};
        for (const frame of plan.frames) {
          const output = record.outputs.find((candidate) => candidate.id === frame.acceptedOutputId);
          if (output) visuals[frame.id] = {
            dataUrl: `/api/gallery/images/${encodeURIComponent(output.generatedImageId)}/content`,
            mimeType: "image/png", generatedImageId: output.generatedImageId,
          };
        }
        setSequenceEnabled(true);
        setPromptText(plan.goal);
        setSequencePlannerCalls(record.execution.plannerCallsUsed);
        sequencePlanRevisionRef.current = Math.max(sequencePlanRevisionRef.current, plan.revision);
        setSequencePlannerState({ status: "review", plan: draft, approved: true, revision: plan.revision });
        if (sources) {
          setReferenceImages(sources.map((reference) => ({ clientId: reference.id, dataUrl: reference.dataUrl, mimeType: reference.mimeType, name: reference.label, size: reference.byteSize })));
          setSequenceReferenceRoles(Object.fromEntries(sources.map((reference) => [reference.id, reference.role])));
        }
        const status = record.execution.status === "complete" ? "complete"
          : record.execution.status === "cancelled" ? "cancelled"
          : record.execution.status === "running" ? "error" : "partial";
        setSequenceExecution({ status, record, visuals, message: sources || plan.references.length === 0
          ? status === "error" ? "This run was interrupted during a frame. Its progress is saved, but the in-flight attempt needs reconciliation before continuing." : "Restored the saved sequence."
          : "Original references are unavailable in this browser. Reattach them before continuing." });
      } catch { /* A missing local cache cannot start provider traffic. */ }
    })();
    return () => { active = false; };
  }, [modelProvider.settings, workspaceStatus?.authenticated, settings.model, localSource]);

  useEffect(() => {
    const alias = modelProvider.settings?.selected?.imageGenerationModelAlias;
    const selected = alias ? getBrowserImageModelByAlias(alias) : null;
    if (!selected || selected.legacyModelId === settings.model) return;
    discardSequencePlan();
    setSettings((current) => {
      const normalized = normalizeBrowserImageUiSettings({
        model: current.model,
        count: Number(current.count),
        aspectRatio: current.aspect,
        imageSize: current.quality,
        reasoning: current.thinking,
        quality: current.providerQuality,
        background: current.background as "auto" | "opaque" | "transparent",
      }, selected.legacyModelId, "standalone-generate");
      return { ...current, model: normalized.model, count: String(normalized.count), aspect: normalized.aspectRatio, quality: normalized.imageSize, thinking: normalized.reasoning, providerQuality: normalized.quality ?? "auto", background: normalized.background ?? "auto" };
    });
  }, [modelProvider.settings?.selected?.imageGenerationModelAlias, settings.model]);

  useEffect(() => {
    discardSequencePlan();
  }, [
    modelProvider.settings?.selected?.chatOrchestrationModelAlias,
    modelProvider.settings?.selected?.imageGenerationModelAlias,
  ]);

  const previousPromptOwner = useRef(libraryOwner.ownerId);
  useEffect(() => {
    if (previousPromptOwner.current === libraryOwner.ownerId) return;
    const hadOwner = typeof previousPromptOwner.current === "string";
    previousPromptOwner.current = libraryOwner.ownerId;
    promptActionRef.current++; promptLoadsRef.current.clear();
    setPromptPresets(initialPromptPresets); setActivePromptId(null); setPromptDialogMode(null);
    setDraftPrompt({ id: "", name: "", thumbnailIcon: DEFAULT_PROMPT_ICON, prompt: "", referenceImages: [] });
    setPromptLibraryStatus("idle"); setPromptLibraryMessage("");
    originalPromptReferencesRef.current = undefined;
    if (hadOwner) { setReferenceImages([]); setPromptText(""); setPreviewReference(null); }
  }, [libraryOwner.ownerId]);

  useEffect(() => {
    const epoch = ++promptListEpochRef.current;
    const owner = libraryOwner.ownerId;
    if (!owner) {
      setPromptPresets(initialPromptPresets); setPromptPresetsOwner(owner); setNextPromptCursor(null);
      setPromptListLoading(owner === undefined); setLoadingMorePrompts(false); promptListBusyRef.current = false;
      return;
    }
    promptListBusyRef.current = true;
    setPromptListLoading(true);
    setLoadingMorePrompts(false);
    setNextPromptCursor(null);
    setPromptListError(null);
    const timer = setTimeout(() => {
      void loadPromptLibraryPage(promptSearch, undefined, fetch, owner).then((page) => {
        if (epoch !== promptListEpochRef.current || !isLibraryOwner(owner)) return;
        setPromptPresetsOwner(owner);
        setPromptPresets((current) => {
          if (!page.authenticated) return initialPromptPresets;
          const known = new Map(current.map((preset) => [preset.id, preset]));
          const incoming = page.promptTemplates.map(promptTemplateToPreset).map((preset) => {
            const cached = known.get(preset.id);
            return cached && cached.referencesLoaded !== false
              && (cached.updatedAt === preset.updatedAt || cached.id === activePromptIdRef.current) ? cached : preset;
          });
          const active = current.find((preset) => preset.persisted && preset.id === activePromptIdRef.current);
          return [...incoming, ...(active && !incoming.some((preset) => preset.id === active.id) ? [active] : []), ...initialPromptPresets];
        });
        setNextPromptCursor(page.nextCursor);
        if (page.authenticated && !promptSearch.trim()) queuePromptReferenceCleanup();
      }).catch((error) => {
        if (epoch === promptListEpochRef.current) setPromptListError(error instanceof Error ? error.message : "Unable to load saved prompts.");
      }).finally(() => {
        if (epoch === promptListEpochRef.current) { promptListBusyRef.current = false; setPromptListLoading(false); }
      });
    }, promptSearch.trim() ? 250 : 0);
    return () => { clearTimeout(timer); promptListEpochRef.current++; };
  }, [promptSearch, promptListReload, libraryOwner.ownerId, libraryOwner.revision]);

  const loadMorePrompts = async () => {
    const owner = libraryOwner.ownerId;
    if (!owner || !isLibraryOwner(owner) || !nextPromptCursor || promptListBusyRef.current) return;
    const epoch = promptListEpochRef.current;
    promptListBusyRef.current = true;
    setLoadingMorePrompts(true);
    setPromptListError(null);
    try {
      const page = await loadPromptLibraryPage(promptSearch, nextPromptCursor, fetch, owner);
      if (epoch !== promptListEpochRef.current || !isLibraryOwner(owner)) return;
      if (!page.authenticated) throw new Error("Sign in to load more prompts.");
      setPromptPresets((current) => {
        const saved = current.filter((preset) => preset.persisted);
        return [...appendUniqueItems(saved, page.promptTemplates.map(promptTemplateToPreset)), ...initialPromptPresets];
      });
      setNextPromptCursor(page.nextCursor);
    } catch (error) {
      if (epoch === promptListEpochRef.current) setPromptListError(error instanceof Error ? error.message : "Unable to load more prompts.");
    } finally {
      if (epoch === promptListEpochRef.current) { promptListBusyRef.current = false; setLoadingMorePrompts(false); }
    }
  };

  useEffect(() => {
    if (referenceImages.length <= referenceImageLimit) return;

    setReferenceImages((current) => current.slice(0, referenceImageLimit));
    setUploadStatus("error");
    setUploadMessage(`${activeModelOption.label} allows ${referenceImageLimit} reference images; extra images were removed.`);
  }, [activeModelOption.label, referenceImageLimit, referenceImages.length]);

  useEffect(() => {
    if (supportsReferenceImages || (referenceImages.length === 0 && !uploadMessage)) return;
    setReferenceImages([]);
    setPreviewReference(null);
    setUploadStatus("error");
    setUploadMessage(`${activeModelOption.label} is text-to-image only and does not accept reference images.`);
  }, [activeModelOption.label, referenceImages.length, supportsReferenceImages, uploadMessage]);

  const openCreatePrompt = () => {
    promptActionRef.current++;
    originalPromptReferencesRef.current = undefined;
    setPromptLibraryStatus("idle");
    setPromptLibraryMessage("");
    if (!workspaceStatus?.authenticated) {
      void requireSignedIn();
      return;
    }

    setDraftPrompt({
      id: "",
      name: "",
      thumbnailIcon: DEFAULT_PROMPT_ICON,
      prompt: "",
      referenceImages: [],
    });
    setPromptIconSearch("");
    setPromptIconPanelOpen(false);
    setActivePromptId(null);
    setPromptDialogMode("create");
  };

  const ensurePromptLoaded = async (preset: PromptPreset) => {
    if (!preset.persisted) return preset;
    const owner = libraryOwner.ownerId;
    if (!owner || !isLibraryOwner(owner)) throw new Error("Verify your prompt library account first.");
    if (preset.referencesLoaded !== false) return preset;
    let pending = promptLoadsRef.current.get(preset.id);
    if (!pending) {
      pending = loadPromptPreset(preset, fetch, owner);
      promptLoadsRef.current.set(preset.id, pending);
    }
    try {
      const loaded = await pending;
      if (!isLibraryOwner(owner)) throw new Error("Prompt library account changed.");
      setPromptPresets((current) => current.map((item) => item.id === loaded.id ? loaded : item));
      return loaded;
    } finally {
      if (promptLoadsRef.current.get(preset.id) === pending) promptLoadsRef.current.delete(preset.id);
    }
  };

  const closePromptDialog = () => {
    promptActionRef.current++;
    if (promptLibraryStatus === "loading") {
      setPromptLibraryStatus("idle");
      setPromptLibraryMessage("");
    }
    setPromptDialogMode(null);
  };

  const openEditPrompt = async (preset: PromptPreset) => {
    if (preset.persisted && !workspaceStatus?.authenticated) {
      void requireSignedIn();
      return;
    }

    const action = ++promptActionRef.current;
    setActivePromptId(preset.id);
    if (preset.referencesLoaded === false) {
      setPromptDialogMode("preview");
      setPromptLibraryStatus("loading");
      setPromptLibraryMessage("Loading prompt images...");
    }
    try {
      preset = await ensurePromptLoaded(preset);
      if (promptActionRef.current !== action) return;
    } catch (error) {
      if (promptActionRef.current === action) {
        setPromptLibraryStatus("error");
        setPromptLibraryMessage(error instanceof Error ? error.message : "Unable to load this prompt.");
      }
      return;
    }
    setPromptLibraryStatus("idle");
    setPromptLibraryMessage("");
    originalPromptReferencesRef.current = preset.referenceImages;
    setDraftPrompt({
      ...preset,
      thumbnailIcon: normalizePromptIcon(preset.thumbnailIcon),
      referenceImages: preset.referenceImages ?? [],
    });
    setPromptIconSearch("");
    setPromptIconPanelOpen(false);
    setActivePromptId(preset.id);
    setPromptDialogMode("edit");
  };

  const openPreviewPrompt = async (preset: PromptPreset) => {
    const action = ++promptActionRef.current;
    setActivePromptId(preset.id);
    setPromptDialogMode("preview");
    setPromptLibraryStatus("idle");
    setPromptLibraryMessage("");
    if (preset.referencesLoaded !== false) return;
    setPromptLibraryStatus("loading");
    setPromptLibraryMessage("Loading prompt images...");
    try {
      await ensurePromptLoaded(preset);
      if (promptActionRef.current !== action) return;
      setPromptLibraryStatus("idle");
      setPromptLibraryMessage("");
    } catch (error) {
      if (promptActionRef.current === action) {
        setPromptLibraryStatus("error");
        setPromptLibraryMessage(error instanceof Error ? error.message : "Unable to load this prompt.");
      }
    }
  };

  const resolvePresetReferenceImage = async (image: PresetReferenceImage): Promise<ReferenceImage> => {
    if (image.dataUrl) {
      return {
        clientId: createReferenceClientId(),
        dataUrl: image.dataUrl,
        mimeType: image.mimeType,
        name: image.name,
        size: image.size,
      };
    }

    if (!image.src) {
      throw new Error(`${image.name} is missing an image source.`);
    }

    const response = await fetch(image.src);
    if (!response.ok) {
      throw new Error(`Failed to attach ${image.name}.`);
    }

    const blob = await response.blob();
    return {
      clientId: createReferenceClientId(),
      dataUrl: await readFileAsDataUrl(blob),
      mimeType: image.mimeType,
      name: image.name,
      size: blob.size || image.size,
    };
  };

  const usePrompt = async (preset: PromptPreset) => {
    if(localSource && localRuntime.retained){setLocalSwitchError("Finish the current request before applying another prompt.");return;}
    const action = ++promptActionRef.current;
    try {
      if (preset.referencesLoaded === false) {
        setPromptLibraryStatus("loading");
        setPromptLibraryMessage("Loading prompt images...");
      }
      preset = await ensurePromptLoaded(preset);
      if (promptActionRef.current !== action) return;
      setPromptLibraryStatus("idle");
      setPromptLibraryMessage("");
    } catch (error) {
      if (promptActionRef.current === action) {
        setPromptLibraryStatus("error");
        setPromptLibraryMessage(error instanceof Error ? error.message : "Unable to load this prompt.");
      }
      return;
    }
    if(localSource && preset.referenceImages?.length){setLocalSwitchError("This preset includes reference images. Choose an editing-capable model before applying it.");return;}
    discardSequencePlan();
    const presetPrompt = preset.prompt.trim();
    setPromptText((current) => {
      const currentPrompt = current.trim();
      if (!currentPrompt) return presetPrompt;
      if (!presetPrompt) return currentPrompt;
      return `${currentPrompt}\n\n${presetPrompt}`;
    });
    setPromptDialogMode(null);

    const presetReferenceImages = preset.referenceImages ?? [];
    if (presetReferenceImages.length === 0) return;

    const remainingSlots = Math.max(0, referenceImageLimit - referenceImages.length);
    if (remainingSlots === 0) {
      setUploadStatus("error");
      setUploadMessage(`${activeModelOption.label} already has ${referenceImageLimit} reference images attached.`);
      return;
    }

    const acceptedReferences = presetReferenceImages.slice(0, remainingSlots);
    const skippedCount = presetReferenceImages.length - acceptedReferences.length;

    setUploadStatus("uploading");
    setUploadMessage(`Attaching ${acceptedReferences.length} prompt reference image${acceptedReferences.length === 1 ? "" : "s"}...`);

    try {
      const nextImages = await Promise.all(acceptedReferences.map(resolvePresetReferenceImage));
      if (promptActionRef.current !== action) return;
      setReferenceImages((current) => [...current, ...nextImages].slice(0, referenceImageLimit));
      setGenerationError(null);
      setUploadStatus("success");
      setUploadMessage(
        skippedCount > 0
          ? `Attached ${nextImages.length}; skipped ${skippedCount} over the ${referenceImageLimit}-image limit.`
          : `Attached ${nextImages.length} prompt reference image${nextImages.length === 1 ? "" : "s"}.`,
      );
    } catch (error) {
      setUploadStatus("error");
      setUploadMessage(error instanceof Error ? error.message : "Failed to attach prompt references.");
    }
  };

  const savePrompt = async () => {
    const owner = libraryOwner.ownerId;
    const action = ++promptActionRef.current;
    if (!(await requireSignedIn()) || promptActionRef.current !== action || !owner || !isLibraryOwner(owner)) return;

    const name = draftPrompt.name.trim();
    const prompt = draftPrompt.prompt.trim();
    if (!name || !prompt) return;

    setPromptLibraryStatus("saving");
    setPromptLibraryMessage("");

    try {
      const referencesChanged = !draftPrompt.persisted || draftPrompt.referenceImages !== originalPromptReferencesRef.current;
      const references = referencesChanged ? await preparePromptReferenceInputs(draftPrompt.referenceImages ?? []) : undefined;
      const body = JSON.stringify({
        name, prompt, thumbnailIcon: normalizePromptIcon(draftPrompt.thumbnailIcon),
        ...(draftPrompt.persisted ? { expectedUpdatedAt: draftPrompt.updatedAt } : {}),
        ...(references !== undefined ? { referenceImages: references } : {}),
      });
      if (!isLibraryOwner(owner)) throw new Error("Prompt account changed before saving.");
      const response = await fetch(
        draftPrompt.persisted ? `/api/prompt-templates/${draftPrompt.id}` : "/api/prompt-templates",
        {
          method: draftPrompt.persisted ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json", "X-Kavero-Owner": owner },
          body,
        },
      );

      if (response.status === 401) {
        await requireSignedIn();
        throw new Error("Sign in to save prompts.");
      }

      if (!response.ok) {
        const errorPayload = await response.json().catch(() => null) as { error?: string; preparedReferences?: unknown } | null;
        if (errorPayload?.preparedReferences && referencesChanged && promptActionRef.current === action) {
          setDraftPrompt((current) => current.referenceImages === draftPrompt.referenceImages
            ? { ...current, referenceImages: recoverPreparedPromptReferences(current.referenceImages ?? [], errorPayload.preparedReferences) }
            : current);
        }
        throw new Error(errorPayload?.error ?? "Unable to save prompt.");
      }

      const payload = (await response.json()) as {
        promptTemplate?: PromptTemplateRecord;
      };
      if (!payload.promptTemplate) {
        throw new Error("Unable to save prompt.");
      }

      invalidateLibrary(owner, "prompts");
      if (!isLibraryOwner(owner) || promptActionRef.current !== action) return;
      setPromptListReload(value => value + 1);
      const nextPrompt = promptTemplateToPreset(payload.promptTemplate);

      setPromptPresets((current) => {
        const withoutExisting = current.filter((preset) => preset.id !== draftPrompt.id && preset.id !== nextPrompt.id);
        return [nextPrompt, ...withoutExisting];
      });
      if (promptActionRef.current === action) {
        setPromptLibraryStatus("idle");
        setPromptLibraryMessage("");
      }
      queuePromptReferenceCleanup();
      if (promptActionRef.current === action && latestPromptDraftRef.current === draftPrompt) {
        setDraftPrompt(nextPrompt);
        setActivePromptId(nextPrompt.id);
        setPromptDialogMode("preview");
      } else if (promptActionRef.current === action && latestPromptDraftRef.current.id === draftPrompt.id) {
        // Retain edits made during upload while updating the identity/version
        // needed for a subsequent save.
        const referencesUnchanged = latestPromptDraftRef.current.referenceImages === draftPrompt.referenceImages;
        if (referencesUnchanged) originalPromptReferencesRef.current = nextPrompt.referenceImages;
        setDraftPrompt((current) => ({
          ...current, id: nextPrompt.id, persisted: true, updatedAt: nextPrompt.updatedAt,
          ...(current.referenceImages === draftPrompt.referenceImages ? { referenceImages: nextPrompt.referenceImages } : {}),
        }));
      }
    } catch (error) {
      if (promptActionRef.current === action) {
        setPromptLibraryStatus("error");
        setPromptLibraryMessage(error instanceof Error ? error.message : "Unable to save prompt.");
      }
    }
  };

  const deletePrompt = async () => {
    const owner = libraryOwner.ownerId;
    const action = ++promptActionRef.current;
    if (!(await requireSignedIn()) || promptActionRef.current !== action || !owner || !isLibraryOwner(owner)) return;
    if (!draftPrompt.id) return;

    setPromptLibraryStatus("saving");
    setPromptLibraryMessage("");

    try {
      if (draftPrompt.persisted) {
        const response = await fetch(`/api/prompt-templates/${draftPrompt.id}`, {
          method: "DELETE", headers: { "X-Kavero-Owner": owner },
        });

        if (!response.ok) {
          throw new Error("Unable to delete prompt.");
        }
      }

      invalidateLibrary(owner, "prompts");
      if (!isLibraryOwner(owner) || promptActionRef.current !== action) return;
      setPromptListReload(value => value + 1);
      setPromptPresets((current) => current.filter((preset) => preset.id !== draftPrompt.id));
      if (promptActionRef.current === action) {
        setPromptLibraryStatus("idle");
        setPromptLibraryMessage("");
        setActivePromptId(null);
        setPromptDialogMode(null);
      }
      queuePromptReferenceCleanup();
    } catch (error) {
      if (promptActionRef.current === action) {
        setPromptLibraryStatus("error");
        setPromptLibraryMessage(error instanceof Error ? error.message : "Unable to delete prompt.");
      }
    }
  };

  const clearUploadFeedbackIfEmpty = (nextLength: number) => {
    if (nextLength > 0) return;
    setUploadStatus("idle");
    setUploadMessage("");
  };

  const removeReferenceImage = (index: number) => {
    const removedId = sequenceReferences[index]?.id;
    setSequencePlannerState((current) => current.status === "review"
      ? {
          ...current,
          approved: false,
          revision: nextSequencePlanRevision(),
          plan: {
            ...current.plan,
            frames: current.plan.frames.map((frame) => ({
              ...frame,
              referenceIds: removedId ? frame.referenceIds.filter((id) => id !== removedId) : frame.referenceIds,
            })),
          },
        }
      : current);
    setReferenceImages((current) => {
      const next = current.filter((_, itemIndex) => itemIndex !== index);
      clearUploadFeedbackIfEmpty(next.length);
      return next;
    });
  };

  const clearReferenceImages = () => {
    setSequencePlannerState((current) => current.status === "review"
      ? { ...current, approved: false, revision: nextSequencePlanRevision(), plan: { ...current.plan, frames: current.plan.frames.map((frame) => ({ ...frame, referenceIds: [] })) } }
      : current);
    setReferenceImages([]);
    setUploadStatus("idle");
    setUploadMessage("");
  };

  const convertFilesToReferenceImages = async (files: File[], limit: number) => {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) {
      throw new Error("Choose PNG, JPEG, WebP, HEIC, or HEIF images.");
    }

    const rejected = imageFiles.find((file) => !isSupportedImageMimeType(file.type));
    if (rejected) {
      throw new Error(`${rejected.name} is not a supported image type.`);
    }

    const oversized = imageFiles.find((file) => file.size > maxReferenceImageBytes);
    if (oversized) {
      throw new Error(`${oversized.name} is ${formatBytes(oversized.size)}. Max is 7 MB.`);
    }

    const acceptedFiles = imageFiles.slice(0, limit);
    const skippedCount = imageFiles.length - acceptedFiles.length;
    const images = await Promise.all(
      acceptedFiles.map(async (file) => ({
        clientId: createReferenceClientId(),
        dataUrl: await readFileAsDataUrl(file),
        mimeType: file.type as ReferenceImage["mimeType"],
        name: file.name,
        size: file.size,
      })),
    );

    return { images, skippedCount };
  };

  const addDraftReferenceImages = async (files: File[]) => {
    const currentCount = draftPrompt.referenceImages?.length ?? 0;
    const remainingSlots = Math.max(0, maxPromptReferenceImages - currentCount);
    if (remainingSlots === 0) return;

    try {
      const { images } = await convertFilesToReferenceImages(files, remainingSlots);
      setDraftPrompt((current) => ({
        ...current,
        referenceImages: [...(current.referenceImages ?? []), ...images],
      }));
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "Failed to add prompt references.");
    }
  };

  const removeDraftReferenceImage = (index: number) => {
    setDraftPrompt((current) => ({
      ...current,
      referenceImages: (current.referenceImages ?? []).filter((_, itemIndex) => itemIndex !== index),
    }));
  };

  const handleDraftReferenceChange = async (event: ChangeEvent<HTMLInputElement>) => {
    await addDraftReferenceImages(Array.from(event.target.files ?? []));
    event.target.value = "";
  };

  const addReferenceImages = async (files: File[]) => {
    const remainingSlots = Math.max(0, referenceImageLimit - referenceImages.length);
    if (remainingSlots === 0) {
      setUploadStatus("error");
      setUploadMessage(`${activeModelOption.label} supports ${referenceImageLimit} reference images.`);
      return;
    }

    setUploadStatus("uploading");
    setUploadMessage("Uploading reference images...");

    try {
      const { images: nextImages, skippedCount } = await convertFilesToReferenceImages(files, remainingSlots);

      invalidateSequenceApproval();
      setReferenceImages((current) => [...current, ...nextImages]);
      setGenerationError(null);
      setUploadStatus("success");
      setUploadMessage(
        skippedCount > 0
          ? `Added ${nextImages.length}; skipped ${skippedCount} over the ${referenceImageLimit}-image limit.`
          : `Added ${nextImages.length} reference image${nextImages.length === 1 ? "" : "s"}.`,
      );
    } catch (error) {
      setUploadStatus("error");
      setUploadMessage(error instanceof Error ? error.message : "Failed to upload image.");
    }
  };

  const addImportedSequenceImages = (images: ReferenceImage[]) => {
    if (!sequenceEnabled || !supportsReferenceImages || sequenceExecution.status !== "idle" || images.length > referenceImageLimit - referenceImages.length) {
      setUploadStatus("error");
      setUploadMessage("Sequence reference capacity changed. Review the import again.");
      return false;
    }
    try { selectedImportTotal(referenceImages.reduce((sum, image) => sum + image.size, 0), images.map((image) => image.size)); }
    catch (error) { setUploadStatus("error"); setUploadMessage(error instanceof Error ? error.message : "Import exceeds reference limits."); return false; }
    invalidateSequenceApproval();
    setReferenceImages((current) => [...current, ...images]);
    setUploadStatus("success");
    setUploadMessage(`Imported ${images.length} ordered sequence reference${images.length === 1 ? "" : "s"}.`);
    return true;
  };

  const handleReferenceDragEnter = (event: DragEvent<HTMLFormElement>) => {
    if (!supportsReferenceImages) return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) {
      return;
    }
    event.preventDefault();
    setIsDraggingReference(true);
  };

  const handleReferenceDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (!supportsReferenceImages) return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setIsDraggingReference(true);
  };

  const handleReferenceDragLeave = (event: DragEvent<HTMLFormElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setIsDraggingReference(false);
  };

  const handleReferenceDrop = async (event: DragEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsDraggingReference(false);
    if (!supportsReferenceImages) {
      setUploadStatus("error");
      setUploadMessage(`${activeModelOption.label} is text-to-image only and does not accept reference images.`);
      return;
    }
    await addReferenceImages(Array.from(event.dataTransfer.files));
  };

  const handleReferenceInputChange = async (event: ChangeEvent<HTMLInputElement>) => {
    await addReferenceImages(Array.from(event.target.files ?? []));
    event.target.value = "";
  };

  const requestPromptRefinement = async (answers: PromptRefinerAnswer[] = []) => {
    if (isGenerating || promptRefiner.status === "loading") return;

    const prompt = promptText.trim();
    if (!prompt && referenceImages.length === 0) {
      setPromptRefiner({
        status: "error",
        answers,
        message: "Add a prompt or reference image before refining.",
      });
      return;
    }

    setIsComposerRaised(true);
    setPromptRefiner({
      status: "loading",
      answers,
      message: answers.length > 0 ? "Using your answer..." : "Reading prompt and references...",
    });

    try {
      const response = await fetch("/api/prompt-refiner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          referenceImages,
          answers,
        }),
      });
      const payload = (await response.json()) as Partial<PromptRefinerApiResponse> & GenerateApiError;

      if (response.status === 401) {
        await requireSignedIn();
        throw new Error("Sign in to refine prompts.");
      }

      if (shouldOpenPromptRefinerGeminiKeyGate(response.status, payload.error)) {
        await requireGeminiKey();
        throw new Error("Add your Gemini API key before refining prompts.");
      }

      if (!response.ok) {
        throw new Error(payload.error || "Prompt refinement failed.");
      }

      if (payload.status === "questions" && payload.question) {
        setPromptRefiner({
          status: "question",
          answers,
          intentSummary: payload.intentSummary ?? "Kavero needs one more detail.",
          question: payload.question,
          maxQuestions: payload.maxQuestions ?? 3,
          customAnswer: "",
        });
        return;
      }

      if (payload.status === "refined" && payload.refinedPrompt) {
        setPromptRefiner({
          status: "refined",
          answers,
          intentSummary: payload.intentSummary ?? "Prompt refined.",
          refinedPrompt: payload.refinedPrompt,
          refinementNote: payload.refinementNote ?? "",
          originalPrompt: promptText,
        });
        return;
      }

      throw new Error("Prompt refinement returned an incomplete response.");
    } catch (error) {
      setPromptRefiner({
        status: "error",
        answers,
        message: error instanceof Error ? error.message : "Prompt refinement failed.",
      });
    }
  };

  const answerPromptRefinerQuestion = (answer: string) => {
    if (promptRefiner.status !== "question") return;
    const nextAnswers = [
      ...promptRefiner.answers,
      {
        question: promptRefiner.question.text,
        answer,
      },
    ];
    void requestPromptRefinement(nextAnswers);
  };

  const replacePromptWithRefinement = () => {
    if (promptRefiner.status !== "refined") return;
    discardSequencePlan();
    setPromptBeforeRefineReplacement(promptRefiner.originalPrompt);
    setPromptText(promptRefiner.refinedPrompt);
  };

  const undoPromptRefinementReplacement = () => {
    if (promptBeforeRefineReplacement === null) return;
    discardSequencePlan();
    setPromptText(promptBeforeRefineReplacement);
    setPromptBeforeRefineReplacement(null);
  };

  const generationActionLock = useRef(false);
  const performGenerate = async (value: string) => {
    if (localSource) { await localRuntime.submit(); return; }
    const prompt = value.trim();
    if (!prompt || isGenerating) return;
    const selectedImageAlias = modelProvider.settings?.selected?.imageGenerationModelAlias;
    if (!selectedImageAlias || !activeImageModels.some((model) => model.modelAlias === selectedImageAlias)) {
      setGenerationError(localEnabled ? "No cloud image model is selected. Choose a local model to use your GPU, or configure a cloud provider in Settings." : "No active image model is selected. Add provider credentials or choose an active model in Settings.");
      return;
    }

    const status = await loadWorkspaceStatus();
    if (!(await requireSignedIn(status))) return;
    if (activeModelMetadata?.provider === "gemini" && !(await requireGeminiKey(status))) return;
    const storageReady = await ensureGenerateStorageReady({
      workspaceStatus: status,
      loadDrivePreflight,
      openGateDialog,
    });
    if (!storageReady) return;

    const runId = crypto.randomUUID();
    const model = settings.model as ModelId;
    const submittedReferenceImages = referenceImages;
    const draftRun: GenerationRun = {
      id: runId,
      ownerId: saveRecovery.owner ?? undefined,
      prompt,
      model,
      modelLabel: activeModelOption.label,
      kind: "image",
      images: [],
      text: "",
      referenceImages: submittedReferenceImages,
      createdAt: new Date().toISOString(),
      settings: { ...settings },
      warnings: [],
    };

    setPromptText("");
    setReferenceImages([]);
    setUploadStatus("idle");
    setUploadMessage("");
    setPreviewReference(null);
    setActiveRun(draftRun);
    setRequestedFocusedImageId(null);
    setGenerationError(null);
    setSettingsOpen(false);
    setIsComposerRaised(false);
    setIsGenerating(true);

    try {
      const { response, payload } = await submissions.submit({
          prompt,
          modelAlias: selectedImageAlias,
          model,
          count: Number(settings.count),
          thinking: settings.thinking,
          aspectRatio: settings.aspect,
          imageSize: settings.quality,
          quality: settings.providerQuality,
          background: settings.background,
          schema: "none",
          referenceImages: submittedReferenceImages,
          clientRunId: runId,
        }, "generation", draftRun.ownerId ?? null);

      if (!response.ok) {
        if (response.status === 409 && (payload.details as { code?: string } | undefined)?.code === "model-selection-stale") {
          setActiveRun(null);
          setPromptText(prompt);
          setReferenceImages(submittedReferenceImages);
          await modelProvider.refresh();
          throw new Error(payload.error || "Your default image model changed. Review it and try again.");
        }
        if (shouldOpenImageGenerationGeminiKeyGate(response.status, payload.error)) {
          setActiveRun(null);
          setPromptText(prompt);
          setReferenceImages(submittedReferenceImages);
          await openImageModelKeyDialog();
          return;
        }

        const fieldErrors = payload.details?.fieldErrors
          ? Object.entries(payload.details.fieldErrors)
              .filter(([, messages]) => messages.length > 0)
              .map(([field, messages]) => `${field}: ${messages.join(", ")}`)
              .join(" ")
          : "";

        throw new Error([payload.error, fieldErrors].filter(Boolean).join(" ") || "Generation failed.");
      }

      const nextRun: GenerationRun = {
        ...draftRun,
        model: payload.model ?? model,
        modelLabel: payload.modelLabel ?? activeModelOption.label,
        kind: payload.kind ?? draftRun.kind,
        images: payload.images ?? [],
        text: payload.text ?? "",
        warnings: payload.warnings ?? [],
        saveRecovery: payload.saveRecovery,
      };

      setActiveRun(nextRun);
      setGenerationHistory((current) => [nextRun, ...current.filter((item) => item.id !== nextRun.id)].slice(0, 10));
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "Generation failed.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerate = async (value: string) => {
    if (generationActionLock.current) return;
    generationActionLock.current = true;
    try { await performGenerate(value); }
    catch (error) { setGenerationError(error instanceof Error ? error.message : "Generation could not start."); }
    finally { generationActionLock.current = false; }
  };

  async function loadDrivePreflight() {
    const preflightResponse = await fetch("/api/google-drive/preflight");
    if (!preflightResponse.ok) return null;
    return (await preflightResponse.json()) as DrivePreflightResponse;
  }

  const startNewPrompt = () => {
    if (localSource) { if (!localRuntime.retained || localRuntime.terminal) localRuntime.clear(); return; }
    setActiveRun(null);
    setRequestedFocusedImageId(null);
    setGenerationError(null);
    setIsComposerRaised(true);
  };

  const requestSequencePlan = async (value = promptText) => {
    const goal = value.trim();
    if (!sequenceEnabled || sequencePlannerState.status === "loading") return;
    if (!goal) {
      setSequencePlannerState({ status: "error", message: "Describe the sequence goal before planning." });
      return;
    }
    if (!sequencePlannerEligible) {
      setSequencePlannerState({ status: "error", message: "Choose an active sequence-eligible chat model in Settings." });
      return;
    }
    if (sequencePlannerCalls >= SEQUENCE_PRODUCT_LIMITS.maximumPlannerCalls) {
      setSequencePlannerState({ status: "error", message: "This draft has reached its planner-call limit. Turn Sequence off and on to start a new draft." });
      return;
    }
    const selectedImageAlias = modelProvider.settings?.selected.imageGenerationModelAlias;
    if (!selectedImageAlias) {
      setSequencePlannerState({ status: "error", message: "Choose an active image model before planning." });
      return;
    }
    const status = await loadWorkspaceStatus();
    if (!(await requireSignedIn(status))) return;

    const plannerCallNumber = sequencePlannerCalls + 1;
    setSequencePlannerCalls(plannerCallNumber);
    setSequencePlannerState({ status: "loading" });
    try {
      const response = await fetch("/api/sequence/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal,
          imageModelAlias: selectedImageAlias,
          plannerCallNumber,
          references: sequenceReferences,
        }),
      });
      const payload = (await response.json().catch(() => null)) as { plan?: SequencePlanDraft; error?: string } | null;
      if (response.status === 401) {
        await requireSignedIn();
        throw new Error("Sign in to plan a sequence.");
      }
      if (shouldOpenPromptRefinerGeminiKeyGate(response.status, payload?.error)) {
        await requireGeminiKey();
        throw new Error("Add your Gemini API key before planning a sequence.");
      }
      if (!response.ok || !payload?.plan) throw new Error(payload?.error ?? "Sequence planning failed.");
      const revision = nextSequencePlanRevision();
      setSequencePlannerState({ status: "review", plan: payload.plan, approved: false, revision });
    } catch (error) {
      setSequencePlannerState({ status: "error", message: error instanceof Error ? error.message : "Sequence planning failed." });
    }
  };

  const handleSequencePlanChange = (plan: SequencePlanDraft) => {
    setSequenceExecution({ status: "idle" });
    sequenceCancelRequestedRef.current = false;
    const revision = nextSequencePlanRevision();
    setSequencePlannerState({ status: "review", plan, approved: false, revision });
  };

  const moveSequenceReference = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= referenceImages.length) return;
    invalidateSequenceApproval();
    setReferenceImages((current) => {
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  };

  const changeSequenceReferenceRole = (id: string, role: SequenceReferenceRole) => {
    invalidateSequenceApproval();
    setSequenceReferenceRoles((current) => ({ ...current, [id]: role }));
  };

  const removeSequenceReference = (id: string) => {
    const index = sequenceReferences.findIndex((reference) => reference.id === id);
    if (index >= 0) removeReferenceImage(index);
  };

  const checkpointSequence = async (record: SequencePersistenceRecord, action: Record<string, unknown>) => {
    const response = await fetch("/api/sequence/runs", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sequenceId: record.id,
        expectedVersion: record.version,
        ...action,
      }),
    });
    const payload = (await response.json().catch(() => null)) as {
      sequence?: SequencePersistenceRecord;
      error?: string;
      details?: { code?: string; currentVersion?: number };
    } | null;
    if (!response.ok || !payload?.sequence) {
      throw new SequenceFrameError(payload?.error ?? "Unable to save sequence progress.", response.status >= 500);
    }
    return payload.sequence;
  };

  const runSequence = async (
    initialRecord: SequencePersistenceRecord,
    initialVisuals: Record<string, SequenceExecutionVisual>,
    sourceReferences: readonly SequencePlannerReferenceInput[] = sequenceReferences,
  ) => {
    const sequenceOwner = saveRecovery.owner;
    let record = initialRecord;
    let visuals = { ...initialVisuals };
    if (record.execution.status === "awaiting-approval") {
      record = await checkpointSequence(record, { action: "start" });
    }

    while (record.execution.status === "running") {
      if (sequenceCancelRequestedRef.current) {
        record = await checkpointSequence(record, { action: "cancel" });
        setSequenceExecution({ status: "cancelled", record, visuals, message: "Execution stopped before the next frame." });
        return;
      }

      const plan = record.planRevisions.find((candidate) => candidate.id === record.execution.activePlanRevisionId);
      const frame = plan?.frames.find((candidate) => candidate.id === record.execution.nextFrameId);
      if (!plan || !frame) {
        setSequenceExecution({ status: "error", record, visuals, message: "The frozen sequence has no executable next frame." });
        return;
      }

      const selectedReferences = selectSequenceReferences({
        frame,
        frames: plan.frames,
        references: plan.references,
        outputs: record.outputs,
        maximumReferences: getBrowserImageModelByAlias(plan.imageModelAlias)?.maximumReferenceImages ?? 0,
      });
      const attemptId = crypto.randomUUID();
      let attemptStarted = false;

      try {
        const frameReferences = selectedReferences.map((selected) => {
          if (selected.kind === "reference") {
            const reference = sourceReferences.find((candidate) => candidate.id === selected.id);
            if (!reference) throw new SequenceFrameError("An approved reference is no longer available in this browser session.", false);
            return { id: reference.id, dataUrl: reference.dataUrl, mimeType: reference.mimeType, name: reference.label };
          }
          const output = record.outputs.find((candidate) => candidate.id === selected.id);
          const visual = output ? visuals[output.frameId] : null;
          if (!output || !visual) throw new SequenceFrameError("A continuity frame is no longer available for reference.", false);
          return { id: output.id, dataUrl: visual.dataUrl, mimeType: visual.mimeType, name: `Accepted frame ${output.frameId}` };
        });
        for (const reference of frameReferences) {
          if (!reference.dataUrl.startsWith("data:")) {
            const imageResponse = await fetch(reference.dataUrl);
            if (!imageResponse.ok) throw new SequenceFrameError("A saved continuity frame could not be loaded from Gallery storage.", false);
            const blob = await imageResponse.blob();
            if (!isSupportedImageMimeType(blob.type) || blob.size === 0 || blob.size > SEQUENCE_PRODUCT_LIMITS.maximumUploadBytes) {
              throw new SequenceFrameError("A saved continuity frame is not a supported reference image within the 10 MiB limit.", false);
            }
            reference.dataUrl = await readFileAsDataUrl(blob);
            reference.mimeType = blob.type;
          }
        }
        const sourceOutputIds = selectedReferences.filter((selected) => selected.kind === "prior-output").map((selected) => selected.id);
        const prompt = buildSequenceFramePrompt(plan, frame);
        record = await checkpointSequence(record, { action: "attempt-start", frameId: frame.id, attemptId, replacesOutputId: frame.acceptedOutputId });
        attemptStarted = true;
        setSequenceExecution({ status: "running", record, visuals, message: `Generating frame ${frame.position} of ${plan.frames.length}…` });
        const { response, payload } = await submissions.submit({
            prompt,
            modelAlias: plan.imageModelAlias,
            model: settings.model,
            count: 1,
            thinking: settings.thinking,
            aspectRatio: settings.aspect,
            imageSize: settings.quality,
            quality: settings.providerQuality,
            background: settings.background,
            schema: "none",
            referenceImages: frameReferences.map(({ dataUrl, mimeType, name }) => ({ dataUrl, mimeType, name })),
            clientRunId: `${record.id}-${frame.id}-${attemptId}`,
            sequenceContext: {
              sequenceId: record.id,
              planRevisionId: plan.id,
              frameId: frame.id,
              framePosition: frame.position,
              attemptId,
              referenceIds: selectedReferences.filter((selected) => selected.kind === "reference").map((selected) => selected.id),
              sourceOutputIds,
            },
          }, "sequence", sequenceOwner);

        if (!response.ok) {
          const retryable = false; // An HTTP error is not proof that paid work never started.
          throw new SequenceFrameError(payload?.error ?? `Frame ${frame.position} generation failed.`, retryable);
        }
        const image = payload?.images?.[0];
        const generatedImageId = payload?.persistence?.generatedImageIds?.[0];
        if (!image || !generatedImageId || !payload?.persistence?.generationId) {
          if (image && payload?.saveRecovery) setActiveRun({
            id: payload.saveRecovery.batchId, prompt, model: payload.model ?? plan.imageModelAlias,
            modelLabel: payload.modelLabel ?? activeModelOption.label, kind: "image", images: [image], text: payload.text ?? "",
            referenceImages: [], createdAt: new Date().toISOString(), settings: { ...settings },
            warnings: payload.warnings ?? [], saveRecovery: payload.saveRecovery,
          });
          throw new SequenceFrameError("The generated frame was retained. Save or download it from the results workspace; sequence execution has stopped.", false);
        }
        record = await checkpointSequence(record, {
          action: "attempt-success",
          attemptId,
          generatedImageId,
          modelAlias: plan.imageModelAlias,
          prompt,
          referenceIds: selectedReferences.filter((selected) => selected.kind === "reference").map((selected) => selected.id),
          sourceOutputIds,
        });
        visuals = {
          ...visuals,
          [frame.id]: { dataUrl: image.dataUrl, mimeType: image.mimeType, generatedImageId },
        };
        const frameRun: GenerationRun = {
          id: payload.persistence.generationId,
          prompt,
          model: payload.model ?? plan.imageModelAlias,
          modelLabel: payload.modelLabel ?? activeModelOption.label,
          kind: "image",
          images: [image],
          text: payload.text ?? "",
          referenceImages: frameReferences.map(({ dataUrl, mimeType, name }) => ({ dataUrl, mimeType: mimeType as ReferenceImage["mimeType"], name, size: 0 })),
          createdAt: new Date().toISOString(),
          settings: { ...settings },
          warnings: payload.warnings ?? [],
          saveRecovery: payload.saveRecovery,
        };
        setGenerationHistory((current) => [frameRun, ...current.filter((item) => item.id !== frameRun.id)].slice(0, 10));
        setSequenceExecution({
          status: record.execution.status === "complete" ? "complete" : "running",
          record,
          visuals,
          message: record.execution.status === "complete" ? "Sequence complete. Every frame was saved independently." : `Saved frame ${frame.position}.`,
        });
      } catch (error) {
        const failure = error instanceof SequenceFrameError ? error : new SequenceFrameError("Sequence outcome is unconfirmed. Check the original submission; no new paid attempt was started.", false);
        if (!attemptStarted) {
          try {
            record = await checkpointSequence(record, { action: "cancel" });
            setSequenceExecution({ status: "cancelled", record, visuals, message: failure.message });
          } catch {
            setSequenceExecution({ status: "error", record, visuals, message: failure.message });
          }
          return;
        }
        try {
          record = await checkpointSequence(record, {
            action: "attempt-failure",
            attemptId,
            errorCode: failure.retryable ? "provider_error" : "invalid_reference_state",
            retryable: failure.retryable,
          });
        } catch (checkpointError) {
          setSequenceExecution({ status: "error", record, visuals, message: checkpointError instanceof Error ? checkpointError.message : failure.message });
          return;
        }
        setSequenceExecution({ status: "partial", record, visuals, message: failure.message });
        return;
      }
    }
  };

  const executeApprovedSequence = async () => {
    if (sequencePlannerState.status !== "review" || !sequencePlannerState.approved || sequenceExecution.status === "saving") return;
    const plannerModelAlias = modelProvider.settings?.selected.chatOrchestrationModelAlias;
    const imageModelAlias = modelProvider.settings?.selected.imageGenerationModelAlias;
    if (!plannerModelAlias || !imageModelAlias) {
      setSequenceExecution({ status: "startup-error", message: "Select active planner and image models first." });
      return;
    }
    const status = await loadWorkspaceStatus();
    if (!(await requireSignedIn(status))) return;
    if (activeModelMetadata?.provider === "gemini" && !(await requireGeminiKey(status))) return;
    if (!(await ensureGenerateStorageReady({ workspaceStatus: status, loadDrivePreflight, openGateDialog }))) return;
    sequenceCancelRequestedRef.current = false;
    setSequenceExecution({ status: "saving", message: "Freezing the approved plan before generation…" });
    try {
      const response = await fetch("/api/sequence/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: promptText.trim(),
          plannerModelAlias,
          imageModelAlias,
          plannerCallsUsed: sequencePlannerCalls,
          revision: sequencePlannerState.revision,
          plan: sequencePlannerState.plan,
          references: sequenceReferences,
        }),
      });
      const payload = (await response.json().catch(() => null)) as { sequence?: SequencePersistenceRecord; error?: string } | null;
      if (!response.ok || !payload?.sequence) throw new SequenceFrameError(payload?.error ?? "Unable to freeze the approved sequence.", response.status >= 500);
      await saveSequenceLocalSources(payload.sequence.id, sequenceReferences);
      await runSequence(payload.sequence, {});
    } catch (error) {
      setSequenceExecution({ status: "startup-error", message: error instanceof Error ? error.message : "Unable to start sequence execution." });
    }
  };

  const cancelSequenceExecution = () => {
    sequenceCancelRequestedRef.current = true;
    setSequenceExecution((current) => current.status === "running" ? { ...current, cancelRequested: true, message: "Stopping after the current frame…" } : current);
  };

  const resumeSequence = async () => {
    if (!(sequenceExecution.status === "partial" || sequenceExecution.status === "cancelled")) return;
    sequenceCancelRequestedRef.current = false;
    try {
      const resumed = await checkpointSequence(sequenceExecution.record, { action: "resume" });
      await runSequence(resumed, sequenceExecution.visuals);
    } catch (error) {
      setSequenceExecution({ ...sequenceExecution, status: "error", message: error instanceof Error ? error.message : "Unable to resume sequence." });
    }
  };

  const regenerateSequence = async (action: { mode: "from-frame"; frameId: string } | { mode: "affected-reference"; referenceId: string }) => {
    if (sequenceExecution.status !== "complete") return;
    const previous = sequenceExecution;
    setSequenceExecution({ ...previous, status: "running", message: "Preparing selected frames for regeneration…" });
    try {
      const scheduled = await checkpointSequence(previous.record, { action: "regenerate", ...action });
      sequenceCancelRequestedRef.current = false;
      await runSequence(scheduled, previous.visuals);
    } catch (error) {
      setSequenceExecution({ ...previous, message: error instanceof Error ? error.message : "Unable to regenerate the selected frames." });
    }
  };

  const replaceSequenceReferenceImage = async (referenceId: string, file: File) => {
    if (sequenceExecution.status !== "complete") return;
    if (!isSupportedImageMimeType(file.type) || file.size === 0 || file.size > SEQUENCE_PRODUCT_LIMITS.maximumUploadBytes) {
      setSequenceExecution({ ...sequenceExecution, status: "error", message: "Choose a supported reference image within the 10 MiB limit." });
      return;
    }
    const existing = sequenceReferences.find((reference) => reference.id === referenceId);
    if (!existing) return;
    const replacementMimeType: ReferenceImage["mimeType"] = file.type;
    const previous = sequenceExecution;
    let scheduled: SequencePersistenceRecord | null = null;
    setSequenceExecution({ ...previous, status: "running", message: "Saving the replacement reference…" });
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const updated: SequencePlannerReferenceInput = { ...existing, dataUrl, mimeType: replacementMimeType, byteSize: file.size, label: file.name.slice(0, 160) };
      const nextSources = sequenceReferences.map((reference) => reference.id === referenceId ? updated : reference);
      await saveSequenceLocalSources(previous.record.id, nextSources);
      scheduled = await checkpointSequence(previous.record, {
        action: "replace-reference", referenceId, label: updated.label,
        dataUrl, mimeType: updated.mimeType, byteSize: updated.byteSize,
      });
      setReferenceImages((current) => current.map((reference, index) => getSequenceReferenceId(reference, index) === referenceId
        ? { ...reference, dataUrl, mimeType: replacementMimeType, size: file.size, name: updated.label } : reference));
      const savedRecord = scheduled;
      const plan = savedRecord.planRevisions.find((revision) => revision.id === savedRecord.execution.activePlanRevisionId);
      if (plan) {
        sequencePlanRevisionRef.current = plan.revision;
        setSequencePlannerState((current) => current.status === "review" ? { ...current, revision: plan.revision, approved: true } : current);
      }
      sequenceCancelRequestedRef.current = false;
      await runSequence(scheduled, previous.visuals, nextSources);
    } catch (error) {
      if (!scheduled) await saveSequenceLocalSources(previous.record.id, sequenceReferences).catch(() => null);
      setSequenceExecution({ ...previous, status: scheduled ? "error" : "complete", record: scheduled ?? previous.record, message: error instanceof Error ? error.message : "Unable to replace the reference." });
    }
  };

  const keepPreviousSequenceImages = async () => {
    if (sequenceExecution.status !== "partial" && sequenceExecution.status !== "cancelled") return;
    const previous = sequenceExecution;
    try {
      const record = await checkpointSequence(previous.record, { action: "keep-previous" });
      setSequenceExecution({ status: "complete", record, visuals: previous.visuals, message: "Kept the previously accepted images." });
    } catch (error) {
      setSequenceExecution({ ...previous, message: error instanceof Error ? error.message : "Unable to keep previous images." });
    }
  };

  const recoverSequence = async () => {
    if (!(sequenceExecution.status === "error" || sequenceExecution.status === "partial")) return;
    const previous = sequenceExecution;
    try {
      let record = previous.record;
      if (record.attempts.some((attempt) => attempt.status === "running" || (attempt.status === "failed" && !attempt.retryable))) {
        record = await checkpointSequence(record, { action: "recover" });
      }
      const visuals = { ...previous.visuals };
      for (const frame of record.planRevisions.find((revision) => revision.id === record.execution.activePlanRevisionId)?.frames ?? []) {
        const output = record.outputs.find((candidate) => candidate.id === frame.acceptedOutputId);
        if (output && visuals[frame.id]?.generatedImageId !== output.generatedImageId) {
          visuals[frame.id] = { dataUrl: `/api/gallery/images/${encodeURIComponent(output.generatedImageId)}/content`, mimeType: "image/png", generatedImageId: output.generatedImageId };
        }
      }
      if (record.execution.status === "partially-complete" || record.execution.status === "failed") {
        setSequenceExecution({ status: "partial", record, visuals, message: "The previous outcome remains unresolved. Check saved results; no new paid attempt was started." });
        return;
      }
      if (record.execution.status === "complete") {
        setSequenceExecution({ status: "complete", record, visuals, message: "Recovered the saved sequence." });
      } else {
        sequenceCancelRequestedRef.current = false;
        await runSequence(record, visuals);
      }
    } catch (error) {
      setSequenceExecution({ ...previous, message: error instanceof Error ? error.message : "Unable to reconcile the interrupted sequence." });
    }
  };

  const handlePrimarySubmit = (value: string) => {
    if (localSource) { if (!localRuntime.pending && !localRuntime.job) void localRuntime.submit(); return; }
    if (sequenceEnabled) {
      void requestSequencePlan(value);
      return;
    }
    void handleGenerate(value);
  };

  const returnToLatestResults = () => {
    const latestRun = generationHistory[0];
    if (!latestRun) return;
    setActiveRun(latestRun);
    setRequestedFocusedImageId(null);
    setGenerationError(null);
    setIsComposerRaised(false);
  };

  const performImageEdit = async (sourceImage: GeneratedImage, editPrompt: string) => {
    const sourceRun = activeRun;
    if (!sourceRun) throw new Error("The source generation is no longer available.");

    const runModel = getBrowserImageModelByAlias(sourceRun.model)
      ?? getBrowserImageModelByLegacyId(sourceRun.settings.model);
    if (!runModel || runModel.provider !== "gemini" || !runModel.supportsReferenceEditing) {
      throw new Error(`${runModel?.displayLabel ?? "This model"} does not support verified iterative editing.`);
    }
    if (!runModel.supportedReferenceMimeTypes.includes(sourceImage.mimeType)) {
      throw new Error(`${runModel.displayLabel} cannot edit ${sourceImage.mimeType} images.`);
    }

    const selectedImageAlias = modelProvider.settings?.selected?.imageGenerationModelAlias;
    if (selectedImageAlias !== runModel.modelAlias) {
      throw new Error(`Restore ${runModel.displayLabel} as the active image model before editing this result.`);
    }

    const status = await loadWorkspaceStatus();
    if (!(await requireSignedIn(status))) throw new Error("Sign in to edit generated images.");
    if (!(await requireGeminiKey(status))) throw new Error("Add your Gemini API key before editing images.");
    const storageReady = await ensureGenerateStorageReady({ workspaceStatus: status, loadDrivePreflight, openGateDialog });
    if (!storageReady) throw new Error("Connect supported storage before editing images.");

    const editRunId = crypto.randomUUID();
    const { response, payload } = await submissions.submit({
        prompt: editPrompt,
        modelAlias: runModel.modelAlias,
        model: runModel.legacyModelId,
        count: 1,
        thinking: sourceRun.settings.thinking,
        aspectRatio: sourceRun.settings.aspect,
        imageSize: sourceRun.settings.quality,
        quality: sourceRun.settings.providerQuality,
        background: sourceRun.settings.background,
        schema: "none",
        referenceImages: [{
          dataUrl: sourceImage.dataUrl,
          mimeType: sourceImage.mimeType,
          name: `generation-${sourceRun.id}-image-${sourceImage.id}.png`,
        }],
        sourceGenerationId: sourceRun.id,
        sourceImageId: sourceImage.id,
        clientRunId: editRunId,
      }, "edit", sourceRun.ownerId ?? sourceRun.saveRecovery?.ownerId ?? null);
    if (!response.ok) {
      if (response.status === 409 && (payload.details as { code?: string } | undefined)?.code === "model-selection-stale") {
        await modelProvider.refresh();
      }
      if (shouldOpenImageGenerationGeminiKeyGate(response.status, payload.error)) {
        await openImageModelKeyDialog();
      }
      throw new Error(payload.error || "Image editing failed.");
    }
    if (!payload.images?.length) throw new Error("Image editing returned no output.");

    const nextRun: GenerationRun = {
      id: editRunId,
      ownerId: sourceRun.ownerId ?? sourceRun.saveRecovery?.ownerId,
      prompt: editPrompt,
      model: payload.model ?? runModel.modelAlias,
      modelLabel: payload.modelLabel ?? runModel.displayLabel,
      kind: "image",
      images: payload.images,
      text: payload.text ?? "",
      referenceImages: [{
        dataUrl: sourceImage.dataUrl,
        mimeType: sourceImage.mimeType as ReferenceImage["mimeType"],
        name: `Generated variation ${sourceImage.variant}`,
        size: Math.ceil((sourceImage.dataUrl.split(",")[1]?.length ?? 0) * 0.75),
      }],
      createdAt: new Date().toISOString(),
      settings: { ...sourceRun.settings, count: "1", model: runModel.legacyModelId },
      warnings: payload.warnings ?? [],
      saveRecovery: payload.saveRecovery,
      parentRunId: sourceRun.id,
      sourceImageId: sourceImage.id,
      iterationRootId: sourceRun.iterationRootId ?? sourceRun.id,
    };

    setGenerationHistory((current) => [
      nextRun,
      sourceRun,
      ...current.filter((item) => item.id !== nextRun.id && item.id !== sourceRun.id),
    ].slice(0, 10));
    setRequestedFocusedImageId(nextRun.images[0]?.id ?? null);
    setActiveRun(nextRun);
  };

  const editGeneratedImage = async (image: GeneratedImage, prompt: string) => {
    if (generationActionLock.current) throw new Error("A generation action is already in progress.");
    generationActionLock.current = true;
    try { await performImageEdit(image, prompt); } finally { generationActionLock.current = false; }
  };

  const promptRefinerPanel = hasPromptRefinerPanel ? (
    <div className="grid gap-2 rounded-xl border border-white/[0.08] bg-black/20 p-2.5 text-left">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.08em] text-accent/90">
            {promptRefiner.status === "loading" ? (
              <Loader2 className="animate-spin" size={13} />
            ) : (
              <Sparkles size={13} />
            )}
            Prompt refiner
          </span>
          <span className="mt-1 block text-[11px] font-semibold leading-4 text-white/54">
            {promptRefiner.status === "loading"
              ? promptRefiner.message
              : promptRefiner.status === "question"
                ? promptRefiner.intentSummary
                : promptRefiner.status === "refined"
                  ? promptRefiner.refinementNote || promptRefiner.intentSummary
                  : promptRefiner.status === "error"
                    ? promptRefiner.message
                    : ""}
          </span>
        </span>
        <button
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-white/50 transition hover:bg-white/[0.08] hover:text-white"
          type="button"
          aria-label="Dismiss prompt refiner"
          onClick={() => setPromptRefiner({ status: "idle", answers: [] })}
        >
          <X size={14} />
        </button>
      </div>

      {promptRefiner.status === "question" ? (
        <div className="grid gap-2">
          <p className="text-[13px] font-extrabold leading-5 text-white/88">
            {promptRefiner.question.text}
          </p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {promptRefiner.question.options
              .filter((option) => !option.allowsCustom)
              .map((option) => (
                <button
                  key={option.id}
                  className="min-h-9 rounded-lg border border-white/[0.08] bg-white/[0.045] px-3 py-2 text-left text-[12px] font-bold leading-4 text-white/72 transition hover:border-accent/50 hover:bg-accent/14 hover:text-white"
                  type="button"
                  onClick={() => answerPromptRefinerQuestion(option.value)}
                >
                  {option.label}
                </button>
              ))}
          </div>
          <div className="grid gap-1.5 sm:grid-cols-[minmax(0,1fr)_auto]">
            <input
              className="h-9 min-w-0 rounded-lg border border-white/[0.08] bg-white/[0.045] px-3 text-[12px] font-semibold text-white outline-none transition placeholder:text-white/34 focus:border-accent/55 focus:ring-2 focus:ring-accent/18"
              placeholder={
                promptRefiner.question.options.find((option) => option.allowsCustom)?.label ?? "Other / expand"
              }
              value={promptRefiner.customAnswer}
              onChange={(event) =>
                setPromptRefiner((current) =>
                  current.status === "question" ? { ...current, customAnswer: event.target.value } : current,
                )
              }
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                const answer = promptRefiner.customAnswer.trim();
                if (!answer) return;
                answerPromptRefinerQuestion(answer);
              }}
            />
            <button
              className="h-9 rounded-lg bg-white/[0.1] px-3 text-[12px] font-extrabold text-white/76 transition hover:bg-white/[0.16] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              type="button"
              disabled={!promptRefiner.customAnswer.trim()}
              onClick={() => answerPromptRefinerQuestion(promptRefiner.customAnswer.trim())}
            >
              Answer
            </button>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-white/32">
            {promptRefiner.answers.length} / {promptRefiner.maxQuestions} questions used
          </span>
        </div>
      ) : null}

      {promptRefiner.status === "refined" ? (
        <div className="grid gap-2">
          <div className="max-h-32 overflow-y-auto rounded-lg border border-white/[0.08] bg-white/[0.04] p-3 text-[12px] font-semibold leading-5 text-white/76 [scrollbar-color:rgb(255_255_255_/_0.28)_transparent]">
            {promptBeforeRefineReplacement !== null ? promptBeforeRefineReplacement : promptRefiner.refinedPrompt}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-white/36">
              {promptBeforeRefineReplacement !== null ? "Original prompt" : "Refined prompt"}
            </span>
            <button
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3 text-[12px] font-medium text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
              type="button"
              disabled={promptBeforeRefineReplacement === null && promptText === promptRefiner.refinedPrompt}
              onClick={
                promptBeforeRefineReplacement !== null
                  ? undoPromptRefinementReplacement
                  : replacePromptWithRefinement
              }
            >
              {promptBeforeRefineReplacement !== null ? <RotateCcw size={14} /> : <Check size={14} />}
              {promptBeforeRefineReplacement !== null ? "Undo replacement" : "Replace prompt"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  ) : null;

  const imageChoices = generationImageOptions({cloud: activeImageModels, availableLocal: availableLocalModels, cloudLogos: Object.fromEntries((modelProvider.settings?.catalog??[]).map(model=>[model.modelAlias,model.providerLogoPath])), localEnabled, connectEnabled: Boolean(connectOwnerId), references: referenceImages.length, sequence: sequenceEnabled || sequenceExecution.status !== "idle", activeResult: Boolean(activeRun), generating: isGenerating});
  const selectedImageChoice = connectSource ? 'connected' : localSource ? `local:${displayedLocalProfile ?? requestedLocalProfile ?? localProfiles[0].profile}` : `cloud:${modelProvider.settings?.selected.imageGenerationModelAlias ?? ''}`;
  const chooseLocalSource = (profile?: LocalProfile) => {
    if (connectBusy || localBusy || modelSelectionBusy) return;
    const blocked = localSourceBlockReason({ references: referenceImages.length, activeResult: Boolean(activeRun), generating: isGenerating, sequence: sequenceEnabled || sequenceExecution.status !== "idle" });
    if (blocked) { setLocalSwitchError(blocked); return; }
    const target = profile ?? availableLocalModels[0];
    if (!target || !availableLocalModels.includes(target)) { setLocalSwitchError("No local image model is ready for your account. Install or prepare one in Model Hub."); return; }
    setRequestedLocalProfile(target);
    setLocalSwitchError(null); setSettingsOpen(false); setConnectSource(false); sessionStorage.removeItem("kavero-connect-source"); setLocalSource(true); sessionStorage.setItem("kavero-local-source", "local");
  };
  const chooseImageModel = async (value: string) => {
    if (connectBusy || localBusy || modelSelectionBusy || imageChoices.find(option => option.value === value)?.disabledReason) return;
    if (value.startsWith('local:')) { const profile = localProfile(value.slice(6)); if (profile) chooseLocalSource(profile.profile); return; }
    if (value === 'connected') {
      setLocalSwitchError(null); setSettingsOpen(false); setLocalSource(false); setConnectSource(true); sessionStorage.setItem("kavero-local-source", "cloud"); sessionStorage.setItem("kavero-connect-source", "computer"); return;
    }
    if (!value.startsWith('cloud:') || !imageChoices.some(option => option.value === value)) return;
    setModelSelectionBusy(true); setLocalSwitchError(null);
    try {
      const result = await modelProvider.saveSelection({imageGenerationModelAlias: value.slice(6)});
      if (!result.ok) { setLocalSwitchError(result.message); return; }
      setLocalSource(false); setConnectSource(false); sessionStorage.removeItem("kavero-connect-source"); sessionStorage.setItem("kavero-local-source", "cloud");
    } catch { setLocalSwitchError('Could not select this model. Retry your selection.'); }
    finally { setModelSelectionBusy(false); }
  };
  const modelControls = generationActive || connectBusy ? null : <div className="fixed right-4 top-16 z-50 w-[min(460px,calc(100vw-2rem))]">
    <div className={`grid gap-2 ${!localSource && !connectSource ? 'grid-cols-2' : 'grid-cols-1'}`} aria-label="Generation models">
      <ModelQuickPicker label="Image model" icon={Images} value={selectedImageChoice} options={imageChoices} emptyLabel={connectSource?"Connected computer":"Choose image model"} disabled={connectBusy || localBusy || modelSelectionBusy} onSelect={value => void chooseImageModel(value)} footer={<Link className="block border-t border-white/10 px-3 py-3 text-xs text-white/60 hover:text-white" href="/settings/models">Manage models & downloads</Link>}/>
      {!localSource && !connectSource && <ModelQuickPicker label="Prompt assistant" icon={BrainCircuit} value={modelProvider.settings?.selected.chatOrchestrationModelAlias ?? ''} options={activeChatModels.map(model => ({value: model.modelAlias, label: model.displayLabel, logo:model.providerLogoPath, description: `Conversation / prompt assistance · ${model.providerLabel}`}))} emptyLabel="Optional" onSelect={chatOrchestrationModelAlias => void modelProvider.saveSelection({chatOrchestrationModelAlias})}/>}
    </div>
    {imageChoices.length === 0 && <Link href="/settings/models" className="mt-2 block text-right text-xs text-white/60 underline">Add an image model</Link>}
    {connectOwnerId&&!connectSource&&<button className="mt-2 text-xs text-white/60 underline" disabled={localBusy||modelSelectionBusy||isGenerating||Boolean(activeRun)||referenceImages.length>0||sequenceEnabled} onClick={()=>{setLocalSource(false);setConnectSource(true);sessionStorage.setItem("kavero-connect-source","computer");}}>Connected computers</button>}
    {localSource&&<div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-white/60"><span>512 × 512 · 1 image · {promptText.length.toLocaleString()} / 1,000 characters</span>{!localRuntime.selectedReady&&!localRuntime.retained&&<button className="underline" onClick={()=>localRuntime.setChoosingModel(true)}>Prepare selected model</button>}</div>}
    {localSwitchError && <p role="alert" className="mt-2 rounded-xl border border-amber-300/20 bg-black p-3 text-xs text-amber-200">{localSwitchError}</p>}
  </div>;
  if(connectSource&&connectOwnerId)return <main className="h-svh w-full overflow-y-auto bg-background font-sans text-text-primary"><SiteNav activeLabel="Generate" ariaLabel="Generate navigation"/>{modelControls}<ConnectGenerationPanel ownerId={connectOwnerId} prompt={promptText} onPromptChange={setPromptText} onBusyChange={setConnectBusy}/></main>;

  return (
    <FloatingTooltip.Provider className="bg-black/72 text-white">
      {modelControls}
      {localSource&&<LocalWorkspaceSetup runtime={localRuntime}/>}
      <main className="relative min-h-svh w-full overflow-hidden bg-black font-sans text-white [isolation:isolate]">
      <div
        className="pointer-events-none fixed left-1/2 top-[25px] z-20 hidden h-px w-[min(880px,76vw)] -translate-x-1/2 bg-[linear-gradient(90deg,transparent,rgb(255_255_255_/_0.16),transparent)] blur-[0.5px] md:block"
        aria-hidden="true"
      />

      <SiteNav activeLabel="Generate" ariaLabel="Generate navigation" />
      {!localSource && saveRecovery.drafts.length > 0 && <div className="relative z-20 mx-auto mt-20 max-w-xl px-4">
        <label className="block text-xs text-white/60">Recover unsaved results
          <select aria-label="Recover unsaved results" disabled={isGenerating} value={cloudRun?.saveRecovery?.batchId ?? ""} onChange={event => {
            const draft = saveRecovery.drafts.find(item => item.saveRecovery?.batchId === event.target.value);
            if (draft) { setActiveRun(draft); setGenerationError(null); }
          }} className="mt-1 w-full rounded-lg border border-white/10 bg-[#151515] px-3 py-2 text-white">
            <option value="">Choose retained results ({saveRecovery.drafts.length})</option>
            {saveRecovery.drafts.map(draft => <option key={draft.saveRecovery!.batchId} value={draft.saveRecovery!.batchId}>{draft.prompt.slice(0, 72)}</option>)}
          </select>
        </label>
      </div>}

      <motion.aside
        className="fixed left-0 top-1/2 z-30 hidden h-[min(58svh,560px)] min-h-[360px] w-[224px] flex-col gap-2 p-1.5 text-white min-[920px]:flex xl:w-[248px]"
        initial={false}
        animate={{
          x: generationActive ? -288 : 0,
          y: "-50%",
          opacity: generationActive ? 0 : 1,
          pointerEvents: generationActive ? "none" : "auto",
        }}
        transition={generationTransition}
        aria-label="Prompt library"
      >
        <div className={`${glassPanelClass} flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl`}>
          <button
            className="m-1.5 grid min-h-[54px] grid-cols-[40px_minmax(0,1fr)] items-center gap-2 rounded-xl bg-white/[0.08] px-2 text-left text-white transition hover:bg-white/[0.12] disabled:cursor-wait disabled:opacity-55"
            type="button"
            onClick={openCreatePrompt}
            disabled={promptLibraryStatus === "loading"}
          >
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-accent/20 text-accent">
              <Plus size={18} />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-extrabold">Add prompt</span>
              <span className="block truncate text-[10px] font-semibold text-white/44">
                Save a reusable generation prompt
              </span>
            </span>
          </button>

          {promptLibraryMessage && (
            <div className="mx-1.5 mb-1 rounded-xl border border-white/[0.08] bg-white/[0.035] px-3 py-2 text-[10px] font-semibold leading-4 text-white/46">
              {promptLibraryMessage}
            </div>
          )}

          {promptListError ? <div role="alert" className="px-3 py-2 text-xs text-red-100">
            {promptListError} <button type="button" className="underline" onClick={() => { if (libraryOwner.ownerId) invalidateLibrary(libraryOwner.ownerId, "prompts"); setPromptListReload((value) => value + 1); }}>Retry list</button>
          </div> : null}
          <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
            {promptListLoading ? (
              <PromptLibrarySkeleton />
            ) : filteredPrompts.length > 0 ? (
              filteredPrompts.map((preset) => (
                <article
                  key={preset.id}
                  className="group mb-1 rounded-xl border border-transparent p-1 transition hover:border-white/[0.08] hover:bg-white/[0.055]"
                >
                  <button
                    className="grid w-full grid-cols-[44px_minmax(0,1fr)] gap-2 text-left"
                    type="button"
                    onClick={() => openPreviewPrompt(preset)}
                  >
                    <span className="relative grid h-11 w-11 place-items-center overflow-hidden rounded-lg bg-white/[0.055] text-white/68">
                      <PromptThumbnail icon={preset.thumbnailIcon} size="sm" />
                      {preset.referencesLoaded === false ? (
                        <span title="Open to load reference images" className="absolute bottom-0.5 right-0.5 rounded bg-black/74 px-1 text-[9px] font-black text-white">…</span>
                      ) : preset.referenceImages?.length ? (
                        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/74 px-1 text-[9px] font-black text-white">
                          {preset.referenceImages.length}
                        </span>
                      ) : null}
                    </span>
                    <span className="min-w-0 py-0.5">
                      <strong className="block truncate text-[12px] font-extrabold text-white/92">
                        {preset.name}
                      </strong>
                      <span className="mt-0.5 block truncate text-[10px] font-semibold leading-4 text-white/42">
                        {preset.prompt}
                      </span>
                    </span>
                  </button>
                  <div className="mt-1 grid grid-cols-3 gap-1 opacity-70 transition group-hover:opacity-100">
                    <button
                      className="grid h-7 place-items-center rounded-lg text-white/58 transition hover:bg-white/[0.08] hover:text-white"
                      type="button"
                      aria-label={`Use ${preset.name}`}
                      onClick={() => void usePrompt(preset)}
                    >
                      <CornerDownLeft size={14} />
                    </button>
                    <button
                      className="grid h-7 place-items-center rounded-lg text-white/58 transition hover:bg-white/[0.08] hover:text-white"
                      type="button"
                      aria-label={`Preview ${preset.name}`}
                      onClick={() => openPreviewPrompt(preset)}
                    >
                      <Eye size={14} />
                    </button>
                    <button
                      className="grid h-7 place-items-center rounded-lg text-white/58 transition hover:bg-white/[0.08] hover:text-white"
                      type="button"
                      aria-label={`Edit ${preset.name}`}
                      onClick={() => openEditPrompt(preset)}
                    >
                      <Edit3 size={14} />
                    </button>
                  </div>
                </article>
              ))
            ) : (
              <div className="grid h-full min-h-[220px] place-items-center px-5 text-center">
                <span>
                  <span className="mx-auto mb-2 grid h-10 w-10 place-items-center rounded-xl bg-white/[0.055] text-white/48">
                    <FileText size={17} />
                  </span>
                  <span className="block text-[12px] font-bold text-white/72">No prompts found</span>
                  <span className="mt-1 block text-[10px] font-medium leading-4 text-white/42">
                    Add one or adjust your search.
                  </span>
                </span>
              </div>
            )}
            {nextPromptCursor ? <button type="button" disabled={loadingMorePrompts || promptListLoading}
              className="my-2 w-full rounded-lg border border-white/15 px-3 py-2 text-xs text-white/70 disabled:opacity-50"
              onClick={() => void loadMorePrompts()}>{loadingMorePrompts ? "Loading..." : "Load more prompts"}</button> : null}
          </div>
        </div>

        <label
          className={`${glassPanelClass} grid h-[54px] grid-cols-[1fr_22px] items-center rounded-xl px-3.5`}
        >
          <span className="sr-only">Search prompts</span>
          <input
            className="min-w-0 bg-transparent text-[12px] font-semibold text-white outline-none placeholder:text-white/46"
            placeholder="Search prompts..."
            maxLength={200}
            value={promptSearch}
            onChange={(event) => setPromptSearch(event.target.value)}
          />
          <Search aria-hidden="true" className="text-white/82" size={17} />
        </label>
      </motion.aside>



      <motion.aside
        className={`${glassPanelClass} fixed right-0 top-1/2 z-30 hidden w-16 flex-col items-center gap-2 rounded-l-2xl bg-black/35 px-2 py-3 min-[760px]:flex`}
        initial={false}
        animate={{
          x: generationActive ? 96 : 0,
          y: "-50%",
          opacity: generationActive ? 0 : 1,
          pointerEvents: generationActive ? "none" : "auto",
        }}
        transition={generationTransition}
        aria-label="Generation controls"
      >
        <FloatingTooltip.Trigger
          content="Search"
          description="Find generated images, prompts, and reusable references."
        >
          <button className={railButtonClass} type="button" aria-label="Search">
            <Search size={18} />
          </button>
        </FloatingTooltip.Trigger>
        <div className="my-1 h-px w-8 bg-white/[0.08]" />
        {railSettingDefinitions.map((definition) => {
          const Icon = definition.icon;
          const selected = getSelectedOption(definition);
          const active = settingsOpen && activeSetting === definition.key;
          const badge = settingBadges[definition.key][settings[definition.key]] ?? selected.label;
          return (
            <FloatingTooltip.Trigger
              key={definition.key}
              content={definition.tooltip}
              description={`${definition.description} Current: ${selected.label}.`}
            >
              <button
                className={`${railButtonClass} ${
                  active
                    ? "bg-white/[0.12] text-white shadow-[inset_0_1px_0_rgb(255_255_255_/_0.08)]"
                    : "text-white/82"
                }`}
                type="button"
                aria-label={definition.tooltip}
                aria-expanded={active}
                onClick={() => {
                  setActiveSetting(definition.key);
                  setSettingsOpen((open) => (activeSetting === definition.key ? !open : true));
                }}
              >
                <Icon size={18} />
                <span
                  className={`absolute bottom-0 right-0 max-w-[30px] truncate rounded-full border px-1.5 py-[1px] text-[9px] font-black leading-3 shadow-[0_6px_18px_rgb(0_0_0_/_0.35)] ${
                    active
                      ? "border-accent/45 bg-accent text-white"
                      : "border-white/[0.08] bg-black/72 text-white/72"
                  }`}
                >
                  {badge}
                </span>
              </button>
            </FloatingTooltip.Trigger>
          );
        })}
      </motion.aside>

      {settingsOpen && (
        <section
          className="fixed right-[76px] top-1/2 z-40 hidden max-h-[min(78svh,720px)] w-[min(360px,calc(100vw-104px))] -translate-y-1/2 overflow-hidden rounded-2xl border border-white/[0.1] bg-black/45 text-white shadow-[0_28px_100px_rgb(0_0_0_/_0.58),inset_0_1px_0_rgb(255_255_255_/_0.08)] backdrop-blur-2xl min-[760px]:flex min-[760px]:flex-col"
          aria-label={`${currentDefinition.label} options`}
        >
          <div className="border-b border-white/[0.08] bg-white/[0.045] px-4 py-3">
            <div className="flex items-center gap-2">
              <CurrentSettingIcon size={16} className="text-accent" />
              <h2 className="text-[13px] font-extrabold">{currentDefinition.label}</h2>
            </div>
            <p className="mt-1 text-[11px] font-medium leading-4 text-white/48">
              {currentDefinition.description}
            </p>
          </div>

          <div className="min-h-0 overflow-y-auto p-3 [scrollbar-color:rgb(255_255_255_/_0.28)_transparent]">
              {currentDefinition.key === "count" ? (
                <div className="grid grid-cols-3 gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.045] p-3 shadow-[inset_0_1px_0_rgb(255_255_255_/_0.05)]">
                  {currentDefinition.options.map((option) => {
                    const selected = settings.count === option.value;
                    return (
                      <button
                        key={option.value}
                        className={`grid h-14 place-items-center rounded-xl border text-[15px] font-black transition ${
                          selected
                            ? "border-white/75 bg-white/[0.14] text-white shadow-[inset_0_1px_0_rgb(255_255_255_/_0.08)]"
                            : "border-white/[0.1] bg-white/[0.035] text-white/60 hover:border-white/36 hover:bg-white/[0.07] hover:text-white"
                        }`}
                        type="button"
                        onClick={() => setSettings((current) => ({ ...current, count: option.value }))}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              ) : currentDefinition.key === "aspect" ? (
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.045] p-3 shadow-[inset_0_1px_0_rgb(255_255_255_/_0.05)]">
                  <div className="grid gap-3 sm:grid-cols-[1fr_128px]">
                    <div className="grid grid-cols-3 gap-2">
                      {currentDefinition.options.map((option) => {
                        const selected = settings.aspect === option.value;
                        return (
                          <button
                            key={option.value}
                            className={`grid h-[46px] place-items-center rounded-md border text-[10px] font-extrabold transition sm:text-[11px] ${
                              selected
                                ? "border-white/80 bg-white/[0.14] text-white"
                                : "border-white/[0.16] bg-white/[0.045] text-white/62 hover:border-white/42 hover:text-white"
                            }`}
                            type="button"
                            onClick={() => setSettings((current) => ({ ...current, aspect: option.value }))}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="relative grid min-h-[118px] place-items-center overflow-hidden rounded-xl border border-white/[0.08] bg-[#1b2632]/80">
                      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgb(255_255_255_/_0.12)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255_/_0.12)_1px,transparent_1px)] bg-[size:38px_38px]" />
                      <div
                        className="relative rounded border-2 border-white/78 bg-white/[0.08] shadow-[0_0_0_1px_rgb(0_0_0_/_0.25)]"
                        style={{ aspectRatio: getSelectedOption(currentDefinition).preview ?? "1 / 1", width: "74px" }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid gap-2">
                  {currentDefinition.options.map((option) => {
                    const selected = settings[currentDefinition.key] === option.value;
                    return (
                      <button
                        key={option.value}
                        className={`grid grid-cols-[1fr_20px] items-center gap-2 rounded-xl border px-3 py-2.5 text-left transition ${
                          selected
                            ? "border-white/18 bg-white/[0.11] text-white"
                            : "border-white/[0.07] bg-white/[0.035] text-white/64 hover:bg-white/[0.07] hover:text-white"
                        }`}
                        type="button"
                        onClick={() => setSettings((current) => {
                          if (currentDefinition.key !== "model") return { ...current, [currentDefinition.key]: option.value };
                          const selectedModel = getBrowserImageModelByLegacyId(option.value);
                          if (selectedModel) void modelProvider.saveSelection({ imageGenerationModelAlias: selectedModel.modelAlias });
                          const normalized = normalizeBrowserImageUiSettings({
                            model: current.model,
                            count: Number(current.count),
                            aspectRatio: current.aspect,
                            imageSize: current.quality,
                            reasoning: current.thinking,
                            quality: current.providerQuality,
                            background: current.background as "auto" | "opaque" | "transparent",
                          }, option.value, "standalone-generate");
                          return {
                            ...current,
                            model: normalized.model,
                            count: String(normalized.count),
                            aspect: normalized.aspectRatio,
                            quality: normalized.imageSize,
                            thinking: normalized.reasoning,
                            providerQuality: normalized.quality ?? "auto",
                            background: normalized.background ?? "auto",
                          };
                        })}
                      >
                        <span>
                          <span className="block text-[12px] font-extrabold">{option.label}</span>
                          <span className="block text-[11px] font-medium leading-4 text-white/45">
                            {option.description}
                          </span>
                        </span>
                        {selected && <Check size={15} className="text-accent" />}
                      </button>
                    );
                  })}
                </div>
              )}
          </div>
        </section>
      )}

      {promptDialogMode && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/34 px-4 backdrop-blur-sm">
          <section
            className="flex h-[min(680px,calc(100svh-28px))] w-[min(960px,calc(100vw-28px))] flex-col overflow-hidden rounded-2xl border border-white/[0.11] bg-black/58 text-white shadow-[0_28px_120px_rgb(0_0_0_/_0.62),inset_0_1px_0_rgb(255_255_255_/_0.08)] backdrop-blur-2xl"
            aria-label="Prompt editor"
          >
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-white/[0.08] bg-white/[0.045] px-4 py-3">
              <span>
                <span className="block text-[13px] font-extrabold">
                  {promptDialogMode === "create"
                    ? "Add prompt"
                    : promptDialogMode === "edit"
                      ? "Edit prompt"
                      : activePrompt?.name ?? "Prompt preview"}
                </span>
                <span className="mt-1 block text-[11px] font-medium leading-4 text-white/48">
                  {promptDialogMode === "preview"
                    ? "Preview, edit, or insert this prompt into the composer."
                    : "Save a reusable prompt with a name, thumbnail, reference images, and prompt body."}
                </span>
              </span>
              <button
                className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/58 transition hover:bg-white/[0.08] hover:text-white"
                type="button"
                aria-label="Close prompt dialog"
                onClick={closePromptDialog}
              >
                <X size={16} />
              </button>
            </div>

            {promptLibraryMessage && (promptLibraryStatus === "loading" || promptLibraryStatus === "error") ? (
              <p role={promptLibraryStatus === "error" ? "alert" : "status"} className="px-4 py-2 text-xs text-white/70">
                {promptLibraryMessage}
              </p>
            ) : null}
            {promptDialogMode === "preview" && activePrompt ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
                  <div className="grid aspect-square place-items-center overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.045]">
                    <PromptThumbnail icon={activePrompt.thumbnailIcon} size="lg" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate text-[18px] font-extrabold">{activePrompt.name}</h3>
                    <p className="mt-3 max-h-[220px] overflow-y-auto whitespace-pre-wrap rounded-2xl border border-white/[0.08] bg-white/[0.04] p-3 text-[12px] font-medium leading-5 text-white/68">
                      {activePrompt.prompt}
                    </p>
                  </div>
                </div>
                {activePrompt.referenceImages?.length ? (
                  <div className="mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.035] p-3">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <span className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-white/46">
                        Attached Images
                      </span>
                      <span className="text-[10px] font-black text-white/40">
                        {activePrompt.referenceImages.length} refs
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {activePrompt.referenceImages.map((image, index) => {
                        const source = getPresetReferenceSource(image);
                        return (
                          <span
                            key={`${image.name}-${index}`}
                            className="grid aspect-square place-items-center overflow-hidden rounded-lg border border-white/[0.08] bg-black/28"
                            title={image.name}
                          >
                            {source ? (
                              <img className="h-full w-full object-contain p-1.5" src={source} alt="" />
                            ) : (
                              <ImageIcon size={16} className="text-white/46" />
                            )}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.045] px-4 text-[12px] font-extrabold text-white/76 transition hover:bg-white/[0.08] hover:text-white"
                    type="button"
                    onClick={() => openEditPrompt(activePrompt)}
                  >
                    <Edit3 size={15} />
                    Edit
                  </button>
                  <button
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-[12px] font-extrabold text-white transition hover:bg-accent-hover"
                    type="button"
                    onClick={() => void usePrompt(activePrompt)}
                  >
                    <CornerDownLeft size={15} />
                    Use prompt
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-5 sm:grid-cols-[minmax(0,1fr)_320px]">
                <label className="grid gap-1.5 sm:col-span-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-white/42">
                    Headline
                  </span>
                  <input
                    className="h-10 rounded-xl border border-white/[0.08] bg-white/[0.045] px-3 text-[13px] font-semibold text-white outline-none transition placeholder:text-white/34 focus:border-accent/60 focus:ring-2 focus:ring-accent/20"
                    placeholder="Prompt name"
                    value={draftPrompt.name}
                    onChange={(event) =>
                      setDraftPrompt((current) => ({ ...current, name: event.target.value }))
                    }
                  />
                </label>

                <div className="grid content-start overflow-hidden rounded-xl border border-white/[0.08] bg-white/[0.035] sm:col-start-1 sm:row-start-2">
                  <button
                    className="grid h-[58px] grid-cols-[34px_minmax(0,1fr)_20px] items-center gap-2 px-3 text-left transition hover:bg-white/[0.06]"
                    type="button"
                    aria-expanded={promptIconPanelOpen}
                    onClick={() => setPromptIconPanelOpen((open) => !open)}
                  >
                    <span className="grid h-8 w-8 place-items-center overflow-hidden rounded-lg border border-white/[0.08] bg-white/[0.045]">
                      <PromptThumbnail icon={draftPrompt.thumbnailIcon} size="sm" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[10px] font-extrabold uppercase tracking-[0.08em] text-white/42">
                        Icon
                      </span>
                      <span className="block truncate text-[12px] font-extrabold text-white/84">
                        {promptIconLabel(draftPrompt.thumbnailIcon.name)}
                      </span>
                    </span>
                    <ChevronDown
                      size={16}
                      className={`text-white/46 transition ${promptIconPanelOpen ? "rotate-180" : ""}`}
                    />
                  </button>

                  <AnimatePresence initial={false}>
                    {promptIconPanelOpen ? (
                      <motion.div
                        key="prompt-icon-picker"
                        className="grid gap-2 overflow-hidden border-t border-white/[0.08] p-2.5"
                        initial={{ height: 0, opacity: 0, y: -4 }}
                        animate={{ height: "auto", opacity: 1, y: 0 }}
                        exit={{ height: 0, opacity: 0, y: -4 }}
                        transition={{ duration: 0.2, ease: "easeOut" }}
                      >
                        <div className="grid grid-cols-[1fr_38px] gap-2">
                          <label className="grid h-8 grid-cols-[18px_minmax(0,1fr)] items-center gap-2 rounded-lg border border-white/[0.08] bg-black/20 px-2">
                            <Search size={14} className="text-white/42" />
                            <input
                              className="min-w-0 bg-transparent text-[12px] font-semibold text-white outline-none placeholder:text-white/36"
                              placeholder="Search icons"
                              value={promptIconSearch}
                              onChange={(event) => setPromptIconSearch(event.target.value)}
                            />
                          </label>
                          <input
                            className="h-8 w-[38px] cursor-pointer rounded-lg border border-white/[0.1] bg-white/[0.045] p-1"
                            type="color"
                            aria-label="Icon color"
                            value={draftPrompt.thumbnailIcon.color}
                            onChange={(event) =>
                              setDraftPrompt((current) => ({
                                ...current,
                                thumbnailIcon: {
                                  ...current.thumbnailIcon,
                                  color: event.target.value,
                                  version: 1,
                                },
                              }))
                            }
                          />
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {PROMPT_ICON_COLORS.map((color) => (
                            <button
                              key={color}
                              className={`h-6 w-6 rounded-md border transition ${
                                draftPrompt.thumbnailIcon.color.toLowerCase() === color
                                  ? "border-white/82 ring-2 ring-white/18"
                                  : "border-white/[0.1] hover:border-white/42"
                              }`}
                              type="button"
                              aria-label={`Use ${color}`}
                              style={{ backgroundColor: color }}
                              onClick={() =>
                                setDraftPrompt((current) => ({
                                  ...current,
                                  thumbnailIcon: { ...current.thumbnailIcon, color, version: 1 },
                                }))
                              }
                            />
                          ))}
                        </div>
                        <div className="grid max-h-[112px] grid-cols-8 gap-1.5 overflow-y-auto pr-1 [scrollbar-color:rgb(255_255_255_/_0.28)_transparent] sm:grid-cols-7">
                          {filteredPromptIcons.map((name) => {
                            const selected = draftPrompt.thumbnailIcon.name === name;
                            return (
                              <button
                                key={name}
                                className={`grid h-9 place-items-center rounded-lg border transition ${
                                  selected
                                    ? "border-accent/70 bg-accent/18 text-white"
                                    : "border-white/[0.08] bg-white/[0.035] text-white/54 hover:border-white/32 hover:bg-white/[0.07] hover:text-white"
                                }`}
                                type="button"
                                title={promptIconLabel(name)}
                                aria-label={`Use ${promptIconLabel(name)}`}
                                onClick={() =>
                                  setDraftPrompt((current) => ({
                                    ...current,
                                    thumbnailIcon: { ...current.thumbnailIcon, name, version: 1 },
                                  }))
                                }
                              >
                                <DynamicIcon name={name as IconName} size={17} />
                              </button>
                            );
                          })}
                          {filteredPromptIcons.length === 0 ? (
                            <span className="col-span-6 rounded-lg border border-white/[0.08] bg-white/[0.035] px-3 py-2 text-[11px] font-semibold text-white/44">
                              No icons found.
                            </span>
                          ) : null}
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>

                <div className="grid content-start gap-1.5 sm:col-start-2 sm:row-span-2 sm:row-start-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-white/42">
                      Reference Images
                    </span>
                    <span className="text-[10px] font-black text-white/38">
                      {draftPrompt.referenceImages?.length ?? 0} / {maxPromptReferenceImages}
                    </span>
                  </div>
                  <label className="grid min-h-[50px] cursor-pointer grid-cols-[34px_minmax(0,1fr)] items-center gap-2 rounded-xl border border-dashed border-white/[0.13] bg-white/[0.035] px-3 transition hover:border-accent/55 hover:bg-accent/10">
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/[0.055] text-white/58">
                      <Images size={17} />
                    </span>
                    <span className="min-w-0 text-left">
                      <span className="block text-[12px] font-extrabold text-white/78">
                        Upload prompt references
                      </span>
                      <span className="block truncate text-[10px] font-semibold text-white/42">
                        These attach automatically when the prompt is used.
                      </span>
                    </span>
                    <input
                      className="sr-only"
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
                      multiple
                      onChange={(event) => void handleDraftReferenceChange(event)}
                    />
                  </label>

                  {draftPrompt.referenceImages?.length ? (
                    <div className="grid grid-cols-7 gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1.5 sm:grid-cols-5">
                      {draftPrompt.referenceImages.map((image, index) => {
                        const source = getPresetReferenceSource(image);
                        return (
                          <span
                            key={`${image.name}-${index}`}
                            className="group relative grid aspect-square place-items-center overflow-hidden rounded-lg bg-black/30"
                            title={`${image.name} (${formatBytes(image.size)})`}
                          >
                            {source ? (
                              <img className="h-full w-full object-contain p-1.5" src={source} alt="" />
                            ) : (
                              <ImageIcon size={16} className="text-white/46" />
                            )}
                            <button
                              className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-md border border-white/20 bg-black/78 text-white shadow-[0_4px_14px_rgb(0_0_0_/_0.38)] transition hover:bg-red-500"
                              type="button"
                              aria-label={`Remove ${image.name}`}
                              onClick={() => removeDraftReferenceImage(index)}
                            >
                              <X size={12} />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  ) : null}
                </div>

                <label className="grid min-h-0 gap-1.5 sm:col-start-1 sm:row-start-3">
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-white/42">
                    Prompt
                  </span>
                  <textarea
                    className={`resize-none rounded-xl border border-white/[0.08] bg-white/[0.045] p-3 text-[13px] font-medium leading-5 text-white outline-none transition-[height,border-color,box-shadow] duration-200 ease-out placeholder:text-white/34 focus:border-accent/60 focus:ring-2 focus:ring-accent/20 ${
                      promptIconPanelOpen ? "h-[188px]" : "h-[330px] sm:h-[312px]"
                    }`}
                    placeholder="Describe the reusable prompt..."
                    value={draftPrompt.prompt}
                    onChange={(event) =>
                      setDraftPrompt((current) => ({ ...current, prompt: event.target.value }))
                    }
                  />
                </label>

                <div className="mt-1 flex items-center justify-between gap-2 sm:col-span-2">
                  {promptDialogMode === "edit" ? (
                    <button
                      className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.035] px-4 text-[12px] font-extrabold text-white/58 transition hover:border-white/[0.14] hover:bg-white/[0.08] hover:text-white"
                      type="button"
                      onClick={() => void deletePrompt()}
                      disabled={promptLibraryStatus === "saving"}
                    >
                      <Trash2 size={15} />
                      Delete
                    </button>
                  ) : (
                    <span />
                  )}
                  <span className="flex justify-end gap-2">
                    <button
                      className="h-10 rounded-xl border border-white/[0.08] bg-white/[0.045] px-4 text-[12px] font-extrabold text-white/68 transition hover:bg-white/[0.08] hover:text-white"
                      type="button"
                      onClick={closePromptDialog}
                    >
                      Cancel
                    </button>
                    <button
                      className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-[12px] font-extrabold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
                      type="button"
                      disabled={
                        !draftPrompt.name.trim() ||
                        !draftPrompt.prompt.trim() ||
                        promptLibraryStatus === "saving"
                      }
                      onClick={() => void savePrompt()}
                    >
                      <Check size={15} />
                      {promptLibraryStatus === "saving" ? "Saving..." : "Save prompt"}
                    </button>
                  </span>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      <section
        className="relative z-10 flex min-h-svh flex-col items-center justify-center px-5 pb-36 pt-24 text-center sm:pb-40 md:px-16"
        aria-label="Generate image prompt"
      >
        {!localSource && !connectSource && <SubmissionRecoveryPanel records={submissions.records} statuses={submissions.statuses} busy={submissions.busy} error={submissions.error}
          onCheck={key => void submissions.check(key)} onRecover={key => void submissions.recover(key)} />}
        <AnimatePresence mode="wait">
          {generationActive ? (
            <motion.div
              key="generation-workspace"
              className="w-full"
              initial={{ opacity: 0, y: 18, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.99 }}
              transition={{ duration: 0.42, ease: "easeOut" }}
            >
              <GenerationResultsWorkspace
                run={activeRun}
                isGenerating={isGenerating}
                loadingPhrase={localSource ? localProgressMessage(localRuntime.job,localRuntime.reconnecting,localRuntime.ready) : loadingPhrase}
                error={generationError}
                sourcePrompt={localSource ? localRuntime.requestPrompt : undefined}
                actionsSlot={localSource ? <LocalWorkspaceActions runtime={localRuntime}/> : cloudRun ? <GenerationSaveControls run={cloudRun} ownerId={saveRecovery.owner} onChange={saveRecovery.updateRun} retentionError={saveRecovery.retentionError}/> : undefined}
                canStartNew={!localSource || !localRuntime.retained || localRuntime.terminal}
                errorAction={!localSource && localEnabled && availableLocalModels.length>0 && !modelProvider.settings?.selected.imageGenerationModelAlias ? <button type="button" className="mt-4 rounded-xl border border-white/20 px-4 py-3 text-sm text-white hover:bg-white/10" onClick={() => chooseLocalSource()}>Use a local image model</button> : undefined}
                onStartNewPrompt={startNewPrompt}
                onEditImage={editGeneratedImage}
                iterationRuns={activeIterationRuns}
                requestedFocusedImageId={requestedFocusedImageId}
                onSelectRun={(run) => {
                  setRequestedFocusedImageId(run.images[0]?.id ?? null);
                  setActiveRun(run);
                }}
              />
            </motion.div>
          ) : (
            <motion.div
              key="generate-hero"
              initial={{ opacity: 0, y: 10, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -16, scale: 0.965, filter: "blur(8px)" }}
              transition={generationTransition}
            >
              <h1 className="m-0 text-[clamp(76px,11vw,176px)] font-light leading-none tracking-normal text-white drop-shadow-[0_24px_80px_rgb(0_0_0_/_0.45)]">
                {brand.name}
              </h1>
              <p className="mt-4 text-[clamp(17px,1.35vw,24px)] font-semibold tracking-normal text-white/88 sm:mt-5">
                Start by describing your picture
              </p>
              {!localSource&&<SequenceToggle enabled={sequenceEnabled} onToggle={setSequenceMode} />}
              {!localSource&&showSequenceSuggestion ? (
                <button
                  type="button"
                  className="mx-auto mt-2 block text-[11px] font-bold text-accent/88 underline decoration-accent/35 underline-offset-4 hover:text-white"
                  onClick={() => setSequenceMode(true)}
                >
                  This sounds like an ordered set. Enable Sequence?
                </button>
              ) : null}
              {sequenceEnabled ? (
                <div className="mx-auto mt-3 flex justify-center">
                  <button ref={sequenceImportButtonRef} type="button" className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-white/80 disabled:opacity-40" disabled={!supportsReferenceImages || referenceImages.length >= referenceImageLimit || sequenceExecution.status !== "idle"} onClick={() => setSequenceImportOpen(true)}>
                    <FileText size={15} /> Import PDF pages or image carousel
                  </button>
                </div>
              ) : null}
              {sequenceEnabled ? (
                <SequencePlannerPanel
                  state={sequencePlannerState}
                  references={sequenceReferences}
                  plannerLabel={selectedChatModel?.displayLabel ?? "No planner selected"}
                  plannerEligible={sequencePlannerEligible}
                  callsUsed={sequencePlannerCalls}
                  onRequestPlan={() => void requestSequencePlan()}
                  onChangePlan={handleSequencePlanChange}
                  onApprove={() => setSequencePlannerState((current) => current.status === "review" ? { ...current, approved: true } : current)}
                  onMoveReference={moveSequenceReference}
                  onChangeReferenceRole={changeSequenceReferenceRole}
                  onRemoveReference={removeSequenceReference}
                  execution={sequenceExecution}
                  onExecute={() => void executeApprovedSequence()}
                  onCancel={cancelSequenceExecution}
                  onResume={() => void resumeSequence()}
                  onRegenerate={(action) => void regenerateSequence(action)}
                  onReplaceReference={(referenceId, file) => void replaceSequenceReferenceImage(referenceId, file)}
                  onKeepPrevious={() => void keepPreviousSequenceImages()}
                  onRecover={() => void recoverSequence()}
                />
              ) : null}
              {generationHistory.length > 0 ? (
                <button
                  className="mx-auto mt-5 inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.1] bg-white/[0.055] px-4 text-[12px] font-extrabold text-white/72 transition hover:bg-white/[0.1] hover:text-white"
                  type="button"
                  onClick={returnToLatestResults}
                >
                  <Images size={15} />
                  Return to results
                </button>
              ) : null}
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {sequenceImportOpen ? <SequenceImportDialog availableSlots={referenceImageLimit - referenceImages.length} existingBytes={referenceImages.reduce((sum, image) => sum + image.size, 0)} onImport={addImportedSequenceImages} onClose={() => { setSequenceImportOpen(false); requestAnimationFrame(() => sequenceImportButtonRef.current?.focus()); }} /> : null}

      {previewReference && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-black/72 px-4 backdrop-blur-xl">
          <section
            className="relative grid max-h-[min(88svh,860px)] w-[min(980px,calc(100vw-28px))] grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-2xl border border-white/[0.12] bg-black/72 text-white shadow-[0_30px_140px_rgb(0_0_0_/_0.78),inset_0_1px_0_rgb(255_255_255_/_0.08)]"
            aria-label="Reference image preview"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-white/[0.045] px-4 py-3">
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-extrabold">
                  {previewReference.name}
                </span>
                <span className="mt-0.5 block text-[11px] font-semibold text-white/44">
                  {previewReference.mimeType} · {formatBytes(previewReference.size)}
                </span>
              </span>
              <button
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/[0.08] bg-white/[0.045] text-white/70 transition hover:bg-white/[0.1] hover:text-white"
                type="button"
                aria-label="Close reference image preview"
                onClick={() => setPreviewReference(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="grid min-h-[320px] place-items-center bg-black/36 p-3">
              {previewReference.mimeType === "image/heic" || previewReference.mimeType === "image/heif" ? (
                <div className="grid justify-items-center gap-3 text-center">
                  <ImageIcon size={34} className="text-white/58" />
                  <p className="max-w-[42ch] text-[13px] font-semibold leading-5 text-white/62">
                    This browser may not preview HEIC or HEIF files, but the reference can still be sent to Gemini.
                  </p>
                </div>
              ) : (
                <img
                  className="max-h-[calc(min(88svh,860px)-88px)] max-w-full object-contain"
                  src={previewReference.dataUrl}
                  alt={previewReference.name}
                />
              )}
            </div>
          </section>
        </div>
      )}

      <AnimatePresence>
        {isDraggingReference && (
          <motion.div
            className={`${glassPanelClass} pointer-events-none fixed bottom-5 left-1/2 z-50 grid w-[min(calc(100vw-28px),860px)] min-h-[112px] -translate-x-1/2 place-items-center rounded-2xl border-accent/45 bg-black/72 text-center backdrop-blur-2xl min-[920px]:bottom-8 min-[920px]:w-[min(calc(100vw-360px),960px)] xl:w-[min(calc(100vw-520px),1080px)]`}
            initial={{ opacity: 0, scale: 0.96, filter: "blur(10px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.98, filter: "blur(8px)" }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          >
            <motion.span
              className="absolute inset-0 rounded-2xl bg-[radial-gradient(circle_at_center,rgb(105_101_253_/_0.24),transparent_68%)]"
              animate={{ opacity: [0.45, 0.8, 0.45] }}
              transition={{ duration: 1.2, repeat: Infinity, ease: "easeInOut" }}
            />
            <span className="relative z-10 grid justify-items-center gap-2 px-5">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent/20 text-accent">
                <ImageIcon size={19} />
              </span>
              <span className="text-[14px] font-extrabold text-white">
                Drop images to attach
              </span>
              <span className="text-[11px] font-semibold text-white/56">
                {referenceImages.length} / {referenceImageLimit} used for {activeModelOption.label}
              </span>
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {(!hidePromptComposerDuringGeneration || !generationActive) && (
        <>
          <input
            ref={referenceFileInputRef}
            className="sr-only"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
            multiple
            disabled={!supportsReferenceImages}
            tabIndex={-1}
            onChange={(event) => void handleReferenceInputChange(event)}
          />

          <AnimatePresence>
            {isPromptComposerCollapsed && (
              <motion.button
                className={`${glassPanelClass} fixed bottom-8 left-1/2 z-50 inline-flex -translate-x-1/2 items-center gap-2 rounded-full px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.08em] text-white/76 shadow-[0_16px_56px_rgb(0_0_0_/_0.5)] transition hover:border-accent/35 hover:bg-white/[0.075] hover:text-white`}
                type="button"
                aria-label="Show prompt composer"
                initial={{ opacity: 0, y: 18, scale: 0.92, filter: "blur(8px)" }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: 14, scale: 0.94, filter: "blur(8px)" }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                onMouseEnter={() => setIsComposerRaised(true)}
                onFocus={() => setIsComposerRaised(true)}
                onClick={() => setIsComposerRaised(true)}
              >
                <span className="relative grid h-5 w-5 place-items-center rounded-full bg-accent/24 text-accent">
                  <motion.span
                    className="absolute inset-0 rounded-full bg-accent/20"
                    animate={{ scale: [1, 1.35, 1], opacity: [0.42, 0.12, 0.42] }}
                    transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
                  />
                  <ChevronDown className="rotate-180" size={13} />
                </span>
                Prompt
              </motion.button>
            )}
          </AnimatePresence>

          <PromptComposer
            aria-label="Generate image prompt composer"
            ariaLabel="Prompt"
            value={promptText}
            onValueChange={handlePromptTextChange}
            onSubmit={handlePrimarySubmit}
            isLoading={isGenerating || sequencePlannerState.status === "loading"}
            submitDisabled={localSource && (localRuntime.busy || Boolean(localRuntime.job) || (!localRuntime.retained && (!localRuntime.selectedReady || Boolean(localRuntime.promptError))))}
            textareaProps={localSource ? {readOnly:localRuntime.retained} : undefined}
            onDragEnter={handleReferenceDragEnter}
            onDragOver={handleReferenceDragOver}
            onDragLeave={handleReferenceDragLeave}
            onDrop={handleReferenceDrop}
            onMouseEnter={() => setIsComposerRaised(true)}
            onMouseLeave={(event) => {
              if (
                generationActive &&
                !composerHasDraft &&
                !event.currentTarget.contains(document.activeElement)
              ) {
                setIsComposerRaised(false);
              }
            }}
            onFocus={() => setIsComposerRaised(true)}
            onBlur={(event) => {
              if (!composerHasDraft && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setIsComposerRaised(false);
              }
            }}
            placeholder="Describe a picture..."
            maxHeight={hasPromptRefinerPanel ? 120 : 240}
            attachmentsSlot={localSource && localRuntime.promptError && promptText.length>1000 ? <p role="alert" className="px-4 py-2 text-xs text-amber-200">{localRuntime.promptError}</p> :
              hasComposerTopPanel ? (
                <div className="grid min-w-0 gap-2">
                  {promptRefinerPanel}
                  {hasReferencePanel ? (
                    <div className="flex min-w-0 items-center gap-3 text-left">
                      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-color:rgb(255_255_255_/_0.24)_transparent]">
                        {referenceImages.map((image, index) => (
                          <button
                            key={`${image.name}-${image.size}-${index}`}
                            className="group relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/[0.06] transition hover:ring-2 hover:ring-white/45"
                            title={`${image.name} (${formatBytes(image.size)})`}
                            type="button"
                            aria-label={`Preview ${image.name}`}
                            onClick={() => setPreviewReference(image)}
                          >
                            {image.mimeType === "image/heic" || image.mimeType === "image/heif" ? (
                              <ImageIcon size={17} className="text-white/62" />
                            ) : (
                              <img className="h-full w-full object-cover" src={image.dataUrl} alt="" />
                            )}
                            <span
                              className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-md border border-white/20 bg-black/78 text-white shadow-[0_4px_14px_rgb(0_0_0_/_0.38)] backdrop-blur transition group-hover:bg-red-500"
                              role="button"
                              aria-label={`Remove ${image.name}`}
                              tabIndex={0}
                              onClick={(event) => {
                                event.stopPropagation();
                                removeReferenceImage(index);
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter" && event.key !== " ") return;
                                event.preventDefault();
                                event.stopPropagation();
                                removeReferenceImage(index);
                              }}
                            >
                              <X size={12} />
                            </span>
                          </button>
                        ))}
                        <span className="min-w-[180px] flex-1">
                          <span className="block truncate text-[12px] font-extrabold text-white/82">
                            {referenceImages.length} / {referenceImageLimit} references
                          </span>
                          <span
                            className={`block truncate text-[10px] font-bold uppercase tracking-[0.08em] ${
                              uploadStatus === "error"
                                ? "text-red-200/80"
                                : uploadStatus === "success"
                                  ? "text-emerald-200/78"
                                  : uploadStatus === "uploading"
                                    ? "text-accent/90"
                                    : "text-white/38"
                            }`}
                          >
                            {uploadMessage || `${activeModelOption.label} limit`}
                          </span>
                        </span>
                      </div>
                      {referenceImages.length > 0 && (
                        <button
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/56 transition hover:bg-white/[0.08] hover:text-white"
                          type="button"
                          aria-label="Remove all reference images"
                          onClick={clearReferenceImages}
                        >
                          <X size={15} />
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : undefined
            }
            classNames={{
              root: `${glassPanelClass} fixed bottom-5 left-1/2 z-40 grid w-[min(calc(100vw-28px),860px)] -translate-x-1/2 grid-cols-[44px_minmax(0,1fr)_auto] overflow-hidden rounded-2xl bg-[linear-gradient(90deg,rgb(70_70_70_/_0.34),rgb(12_12_12_/_0.34))] shadow-[0_28px_100px_rgb(0_0_0_/_0.62),inset_0_1px_0_rgb(255_255_255_/_0.065)] backdrop-blur-2xl transition-[transform,opacity,filter] duration-500 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] min-[920px]:bottom-8 min-[920px]:w-[min(calc(100vw-360px),960px)] sm:grid-cols-[48px_minmax(0,1fr)_auto] xl:w-[min(calc(100vw-520px),1080px)] ${
                generationActive
                  ? isPromptComposerCollapsed
                    ? "pointer-events-none translate-y-[132px] scale-[0.94] opacity-0 blur-sm"
                    : "translate-y-0 opacity-100 saturate-100"
                  : "translate-y-0"
              } ${
                hasComposerTopPanel
                  ? "[grid-template-rows:auto_minmax(0,1fr)_auto]"
                  : "[grid-template-rows:minmax(0,1fr)_auto]"
              }`,
              leadingSlot: `${hasComposerTopPanel ? "row-start-3" : "row-start-2"} col-start-1 flex items-center justify-center pb-2 pl-2`,
              leadingButton:
                "grid h-8 w-8 place-items-center rounded-lg text-white/52 transition hover:bg-white/[0.06] hover:text-white",
              textarea:
                `${hasComposerTopPanel ? "row-start-2 border-t border-white/[0.08]" : "row-start-1"} col-span-3 col-start-1 h-16 min-h-16 w-full resize-none overflow-y-auto bg-transparent px-5 pb-0 pr-16 pt-4 text-left text-[14px] font-semibold leading-6 text-white outline-none placeholder:text-white/44 [scrollbar-color:rgb(255_255_255_/_0.34)_transparent] sm:px-6 sm:pr-16 sm:text-[15px]`,
              attachmentsSlot:
                "col-span-3 col-start-1 row-start-1 bg-white/[0.045] px-4 py-2",
              actionsSlot: `${hasComposerTopPanel ? "row-start-3" : "row-start-2"} pointer-events-none col-span-2 col-start-2 flex items-center justify-end gap-1.5 p-2 pl-0`,
              actionButton:
                `pointer-events-auto absolute right-2 grid h-10 w-10 place-items-center rounded-xl bg-transparent text-accent transition hover:bg-accent/10 hover:text-blue-50 disabled:cursor-not-allowed disabled:opacity-45 ${
                  hasReferencePanel ? "top-[74px]" : "top-3"
                }`,
              submitButton: `inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent/60 px-0 text-blue-50 shadow-[0_10px_26px_rgb(105_101_253_/_0.24),inset_0_1px_0_rgb(255_255_255_/_0.18)] transition hover:bg-accent disabled:cursor-wait disabled:opacity-80 ${
                isGenerating ? "bg-accent ring-2 ring-accent/24" : ""
              } pointer-events-auto`,
              submitLabel: "sr-only",
              desktopSubmitIcon: "grid",
              mobileSubmitIcon: "sm:hidden",
            }}
            leadingAction={localSource ? undefined : {
              label: supportsReferenceImages ? "Upload reference images" : `${activeModelOption.label} is text-to-image only`,
              icon: <ImageIcon size={17} />,
              onClick: () => supportsReferenceImages
                ? referenceFileInputRef.current?.click()
                : setUploadMessage(`${activeModelOption.label} is text-to-image only and does not accept reference images.`),
            }}
            actions={
              localSource || hasPromptRefinerPanel
                ? []
                : [
                    {
                      label: "Refine prompt",
                      icon: <WandSparkles size={21} />,
                      onClick: () => void requestPromptRefinement([]),
                    },
                  ]
            }
            submitLabel={sequenceEnabled ? (sequencePlannerState.status === "loading" ? "Planning sequence" : "Plan sequence") : (isGenerating ? "Generating" : "Generate")}
            submitIcon={<SubmitGlyph isGenerating={isGenerating || sequencePlannerState.status === "loading"} />}
          />
        </>
      )}
      <AnimatePresence>
        {gateDialog ? (
          <GateDialogModal
            dialog={gateDialog}
            onCancel={() => resolveGateDialog(false)}
            onConfirm={() => resolveGateDialog(true)}
          />
        ) : null}
      </AnimatePresence>
      </main>
    </FloatingTooltip.Provider>
  );
}
