import { localImageLimits, profileForSnapshot, type RecipeIdentity } from "./local/browser-profiles";
import { z } from "zod";
import { getCatalogModelFacts } from "./catalog";

const label = z.string().trim().min(1).max(200);
const limit = z.number().int().positive().safe().optional();
export const registration = z
  .object({
    name: label,
    version: label.optional(),
    type: label.optional(),
    architecture: label.optional(),
    format: label.optional(),
    dependencies: z.array(label).max(16).optional(),
    hardware: label.optional(),
    declares: z
      .array(z.enum(["text-to-image", "reference-edit", "plan", "image-input"]))
      .max(4)
      .optional(),
    contextTokens: limit,
    outputTokens: limit,
  })
  .strict();

function tokenLimit(value?: number) {
  return value ? { source: "user", value } : { source: "unknown" };
}

export function inspectRegistration(input: unknown) {
  const model = registration.parse(input);
  const catalog = getCatalogModelFacts(model.name);
  return {
    model,
    declarations: model.declares ?? [],
    contextWindow: tokenLimit(model.contextTokens),
    outputTokens: tokenLimit(model.outputTokens),
    catalogHints: catalog
      ? {
          source: "catalog",
          imageInput: catalog.capabilities.supportsMultimodalImageInput,
          textToImage: catalog.image?.supportsTextToImage ?? false,
          referenceEdit: catalog.image?.supportsReferenceEditing ?? false,
          maxReferences: catalog.image?.maximumReferenceImages,
          planner: catalog.capabilities.sequencePlanner,
        }
      : null,
    // Matching an alias or file name cannot identify an installed package.
    runtime: model.format && !/^(gguf|safetensors)$/i.test(model.format) ? "unsupported" : "unknown",
    reason: "Requires a compatible, inspected installation and a verified operation.",
    verified: [],
  };
}

export const registrations = z
  .array(registration)
  .max(50)
  .refine((rows) => new Set(rows.map((row) => row.name)).size === rows.length);

export function listRegistrations(preferences: unknown) {
  const parsed = z.object({ registeredModels: registrations }).safeParse(preferences);
  return parsed.success ? parsed.data.registeredModels.map(inspectRegistration) : [];
}

export function inspectLocalSource(
  snapshot: RecipeIdentity & {
    declared: { task: string | null } | null;
    components: readonly { role: string }[];
  },
) {
  const recipe = profileForSnapshot(snapshot);
  return {
    publisherTask: snapshot.declared?.task ?? null,
    format: snapshot.selectedFile?.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? null,
    architecture: recipe?.architecture ?? null,
    dependencies: snapshot.components.map((component) => component.role),
    prompt: recipe
      ? { source: "application-cap", utf16: localImageLimits.maxPromptCharacters }
      : { source: "unknown" },
    contextWindow: { source: "unknown" },
    outputTokens: { source: "unknown" },
    verified: [],
  };
}
