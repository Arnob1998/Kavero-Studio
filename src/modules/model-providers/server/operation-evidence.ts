import { createHash } from "node:crypto";
import type { ResolvedModelCredentials } from "./runtime-credentials";
import { z } from "zod";
import { getAzureOpenAiEnvCredentials, getAzureOpenAiImageEnvCredentials } from "./azure-routing";
import { getCatalogModelFacts, supportsAzureSequencePlanner } from "../catalog";
import { getModelGatewayConfig } from "../gateway-config";
import { matchesEvidence, type VerificationScope } from "./verification";

const deployment = z.object({
  revision: z.string().trim().min(1),
  deployment: z.string().trim().min(1),
});
export const standardRender = {
  count: 1,
  aspectRatio: "auto",
  imageSize: "1K",
  thinking: "balanced",
  quality: "auto",
  background: "auto",
  schema: "none",
};
type Render = typeof standardRender & {
  referenceImages?: readonly unknown[] | null;
  referenceImage?: unknown;
};
export type Target =
  | { alias: string; operation: "plan"; references: number; types?: string[]; segment?: boolean }
  | { alias: string; operation: "text-to-image"; settings: Render };

export function referenceTypes(target: Target) {
  if (target.operation === "plan")
    return target.types ?? Array.from({ length: target.references }, () => "image/png");
  const { referenceImages, referenceImage } = target.settings;
  return (referenceImages ?? (referenceImage ? [referenceImage] : [])).map((image) =>
    typeof image === "object" && image && "mimeType" in image ? String(image.mimeType) : "",
  );
}

function readJson(value?: string) {
  try {
    return JSON.parse(value ?? "null");
  } catch {
    return null;
  }
}

// Only the operator can supply deployment pins and probe receipts. Never read them from preferences.
export type AccountRuntime =
  | { userId: string; source: "direct-gemini"; apiKey: string }
  | { userId: string; source: "user-byok"; resolution: ResolvedModelCredentials };

export function azureConnection(target: Target, runtime?: AccountRuntime) {
  if (runtime?.source === "user-byok") return runtime.resolution.credentials;
  return target.operation === "plan" ? getAzureOpenAiEnvCredentials() : getAzureOpenAiImageEnvCredentials();
}

export function probeScope(target: Target, runtime?: AccountRuntime): VerificationScope | null {
  const config = getModelGatewayConfig();
  const model = getCatalogModelFacts(target.alias);
  const pin = deployment.safeParse(readJson(process.env.KAVERO_MODEL_DEPLOYMENTS)?.[target.alias]);
  if (!model || !pin.success) return null;
  const direct = runtime?.source === "direct-gemini";
  if (
    direct
      ? config.status !== "disabled" || model.provider !== "gemini" || !runtime.apiKey
      : config.status !== "configured"
  )
    return null;
  if (
    runtime?.source === "user-byok" &&
    (runtime.resolution.modelAlias !== target.alias || runtime.resolution.credentialSource !== "user-byok")
  )
    return null;
  const endpoint = config.status === "configured" ? config.baseUrl : "direct-gemini";
  const azure = model.provider === "azure-openai" ? azureConnection(target, runtime) : null;
  if (
    model.provider === "azure-openai" &&
    (!azure ||
      !("baseModel" in azure) ||
      typeof azure.baseModel !== "string" ||
      (target.operation === "plan" && !target.segment && !supportsAzureSequencePlanner(azure.baseModel)))
  )
    return null;
  const gateway = runtime
    ? endpoint +
      "#" +
      createHash("sha256")
        .update(
          JSON.stringify([
            runtime.userId,
            runtime.source,
            direct ? runtime.apiKey : runtime.resolution.credentials,
          ]),
        )
        .digest("hex")
    : azure
      ? endpoint + "#" + createHash("sha256").update(JSON.stringify(azure)).digest("hex")
      : endpoint;
  const types = referenceTypes(target);
  if (types.length > 4 || types.some((type) => !["image/png", "image/jpeg", "image/webp"].includes(type)))
    return null;
  const base = { alias: target.alias, ...pin.data, gateway, operation: target.operation };
  if (target.operation === "plan") {
    if (
      types.length !== target.references ||
      (types.length && !model.capabilities.sequencePlanner?.imageInput.eligible) ||
      !model.capabilities.sequencePlanner?.eligible
    )
      return null;
    if (target.segment) {
      if (
        types.length !== 1 ||
        (direct &&
          model.model !== "gemini/" + (process.env.CANVAS_ASSISTANT_MODEL ?? "gemini-3.1-pro-preview"))
      )
        return null;
      return {
        ...base,
        operation: "segment-plan",
        parameters: JSON.stringify([model.model, "segment-plan-v1", types]),
      };
    }
    return {
      ...base,
      parameters: JSON.stringify([model.model, "sequence-schema-v1", types.length ? types : "text-only"]),
    };
  }
  const settings = target.settings;
  if (
    !model.image?.selectable ||
    !model.image.supportsTextToImage ||
    (types.length > 0 &&
      (!model.image.supportsReferenceEditing || types.length > model.image.maximumReferenceImages))
  )
    return null;
  if (settings.schema === "auto-segment") {
    if (
      types.length !== 1 ||
      model.provider !== "gemini" ||
      !model.image.compatibility["auto-segment-isolation"] ||
      settings.count !== 1 ||
      settings.aspectRatio !== "auto" ||
      settings.imageSize !== "1K"
    )
      return null;
    return {
      ...base,
      operation: "auto-segment",
      parameters: JSON.stringify([model.model, types, direct ? "fast-1K" : "source-aligned"]),
    };
  }
  if (settings.schema.startsWith("canvas-") && types.length) return null;
  if (!["none", "canvas", "canvas-white", "canvas-black", "canvas-auto"].includes(settings.schema))
    return null;
  if (!Number.isInteger(settings.count) || settings.count < 1 || settings.count > model.image.count.maximum)
    return null;
  const { imageSize, aspectRatio, background, quality, thinking } = settings;
  if (quality !== "auto" || !model.image.background.values.some((value) => value === background)) return null;
  if (!model.image.size.aspectRatios.includes(aspectRatio)) return null;
  const size = model.image.size.presets.find((item) => item.value === imageSize);
  if (!size) return null;
  if (model.provider === "gemini") {
    if (thinking !== "balanced" || background !== "auto") return null;
    if (model.image.model === "gemini-2.5-flash-image" && imageSize !== "1K") return null;
  } else {
    if (!["balanced", "provider-managed"].includes(thinking)) return null;
    if (aspectRatio !== "auto" && size.aspectRatio !== aspectRatio) return null;
  }
  return {
    ...base,
    operation: types.length ? "reference-edit" : base.operation,
    parameters: JSON.stringify([
      model.model,
      {
        ...standardRender,
        ...(types.length ? { types } : {}),
        thinking: model.provider === "gemini" ? thinking : "provider-managed",
        background,
        count: settings.count,
        schema: settings.schema,
        imageSize: settings.imageSize,
        aspectRatio: settings.aspectRatio,
      },
    ]),
  };
}

export function hasEvidence(target: Target) {
  const scope = probeScope(target);
  return !!scope && matchesEvidence(scope, readJson(process.env.KAVERO_MODEL_EVIDENCE));
}

type Account = { userId: string; apiKey?: string; resolution?: ResolvedModelCredentials };
export function requireEvidence(
  target: Target,
  source: string | undefined,
  account: Account,
): Promise<Response | null>;
export function requireEvidence(target: Target, source?: string): Response | null;
export function requireEvidence(
  target: Target,
  source?: string,
  account?: Account,
): Response | null | Promise<Response | null> {
  if (account) return checkAccount(target, source, account);
  return gatewayGuard(target, source);
}

async function checkAccount(target: Target, source: string | undefined, account: Account) {
  if (source === "gateway-env") return gatewayGuard(target, source);
  try {
    const { receiptStore, resolveRuntime } = await import("./account-evidence");
    const { userId, apiKey, resolution } = account;
    const runtime =
      source === "direct-gemini" && apiKey
        ? ({ source, userId, apiKey } as const)
        : source === "user-byok" && resolution
          ? ({ source, userId, resolution } as const)
          : !source
            ? await resolveRuntime(userId, target)
            : null;
    if (runtime === "gateway-env") return gatewayGuard(target, runtime);
    const scope = runtime && probeScope(target, runtime);
    if (scope && (await receiptStore(userId, scope).check())) return null;
  } catch {
    return Response.json(
      { code: "verification-required", error: "Unable to check model verification. Try again later." },
      { status: 409 },
    );
  }
  return Response.json(
    {
      code: "verification-required",
      error: `${target.alias} needs verification for these settings. Open Settings → Models → Model registry.`,
    },
    { status: 409 },
  );
}

function gatewayGuard(target: Target, source?: string) {
  const scope = probeScope(target);
  if (
    (!source || source === "gateway-env") &&
    scope &&
    matchesEvidence(scope, readJson(process.env.KAVERO_MODEL_EVIDENCE))
  )
    return null;
  const operation =
    target.operation === "plan"
      ? target.references
        ? "planning with images"
        : "sequence planning"
      : target.settings.referenceImages?.length || target.settings.referenceImage
        ? "reference editing"
        : "text-to-image generation";
  const reason =
    scope && (!source || source === "gateway-env")
      ? "Ask the operator to verify this deployment and settings."
      : "This deployment or parameter combination has no compatible verification check.";
  return Response.json(
    {
      code: "verification-required",
      error: `${target.alias} needs verification for ${operation}. ${reason}`,
    },
    { status: 409 },
  );
}

export function requireSequenceEvidence(
  planner: string,
  renderer: string,
  types: string[],
  userId: string,
  frame?: Render,
): Promise<Response | null> | null;
export async function requireSequenceEvidence(
  planner: string,
  renderer: string,
  types: string[],
  userId: string,
  frame?: Render,
) {
  const first = await requireEvidence(
    { alias: planner, operation: "plan", references: types.length, types },
    undefined,
    { userId },
  );
  if (first) return first;
  const image = getCatalogModelFacts(renderer)?.image;
  return requireEvidence(
    {
      alias: renderer,
      operation: "text-to-image",
      settings: frame ?? {
        ...standardRender,
        imageSize: image?.size.defaultSize ?? "1K",
        referenceImages: types.map((mimeType) => ({ mimeType })),
      },
    },
    undefined,
    { userId },
  );
}
