import { promptForCanvasGeneration } from "@/modules/model-providers/canvas-image-prompt";
import { segmentPlanSchema } from "@/modules/model-providers/segment-plan";
import { GoogleGenAI, ThinkingLevel, type GenerateContentConfig } from "@google/genai";
import { getCatalogModelFacts } from "@/modules/model-providers/catalog";
import { createGeminiGenerateContentConfig } from "@/modules/model-providers/image-adapters";
import { getModelGatewayConfig } from "@/modules/model-providers/gateway-config";
import { getChatCompletionParameterOverrides } from "@/modules/model-providers/chat-request-policy";
import { createLiteLlmClient } from "@/modules/model-providers/litellm-client";
import { generateLiteLlmImage } from "@/modules/model-providers/litellm-image-generation";
import { visualProbe } from "./visual-probe";
import {
  buildAzureOpenAiImageLiteLlmRequest,
  buildAzureOpenAiLiteLlmRequest,
} from "@/modules/model-providers/server/azure-routing";
import {
  azureConnection,
  probeScope,
  referenceTypes,
  type AccountRuntime,
  type Target,
} from "@/modules/model-providers/server/operation-evidence";
import { checkCutout, checkImage, verifyOperation } from "@/modules/model-providers/server/verification";
import { sequencePlanJsonSchema, validateAndNormalizeSequencePlan } from "../sequence/planner-schema";

export async function probeManaged(
  target: Target,
  estimateUSD: number,
  confirm: Parameters<typeof verifyOperation>[2],
  runtime?: AccountRuntime,
  abort?: AbortSignal,
) {
  const scope = probeScope(target, runtime);
  const config = getModelGatewayConfig();
  const entry = getCatalogModelFacts(target.alias);
  if (!entry || !scope) throw Error("No compatible pinned deployment.");
  const { modelAlias, provider, model } = entry;
  const azure = provider === "azure-openai" ? azureConnection(target, runtime) : null;
  return verifyOperation(scope, estimateUSD, confirm, async () => {
    const types = referenceTypes(target);
    const visual = types.length ? await visualProbe(types) : null;
    const images = visual?.images ?? [];
    const deadline = AbortSignal.timeout(120000);
    const signal = abort ? AbortSignal.any([abort, deadline]) : deadline;
    const direct = runtime?.source === "direct-gemini" ? new GoogleGenAI({ apiKey: runtime.apiKey }) : null;
    const personal = runtime?.source === "user-byok" ? runtime.resolution : null;

    async function gemini(task: string, options: GenerateContentConfig) {
      if (!direct) throw Error("Missing Gemini connection");
      const response = await direct.models.generateContent({
        model: model.replace(/^gemini\//, ""),
        contents: [
          { text: task },
          ...images.map(({ dataUrl, mimeType }) => ({
            inlineData: { mimeType, data: dataUrl.split(",")[1] },
          })),
        ],
        config: { ...options, abortSignal: signal, httpOptions: { retryOptions: { attempts: 1 } } },
      });
      return response.candidates?.[0]?.content?.parts?.filter((part) => !part.thought) ?? [];
    }

    if (target.operation === "plan") {
      const task = target.segment
        ? "Return a JSON object with a segments array describing only the top left tile. Give it string fields id, label (the color alone), category (objects), location, visualIdentity, description and isolationPrompt. Use red, green, blue, yellow, magenta or cyan."
        : "Create a two-frame sequence showing a sailboat arriving at a dock. Use no reference IDs. " +
          (visual?.instruction ?? "");
      let text;
      if (direct) {
        const parts = await gemini(task, {
          temperature: 0.25,
          responseMimeType: "application/json",
          responseJsonSchema: target.segment ? undefined : sequencePlanJsonSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
        });
        text = parts.map((part) => part.text).join("");
      } else {
        if (config.status !== "configured") throw Error("Missing gateway");
        let body: Record<string, unknown> = {
          model: modelAlias,
          ...getChatCompletionParameterOverrides({
            model:
              azure && "baseModel" in azure && typeof azure.baseModel === "string" ? azure.baseModel : model,
            provider,
            temperature: target.segment ? 0.2 : 0.25,
          }),
          response_format: target.segment
            ? { type: "json_object" }
            : {
                type: "json_schema",
                json_schema: { name: "kavero_sequence_plan", strict: true, schema: sequencePlanJsonSchema },
              },
          messages: [
            {
              role: "user",
              content: visual
                ? [
                    { type: "text", text: task },
                    ...images.map((image) => ({ type: "image_url", image_url: { url: image.dataUrl } })),
                  ]
                : task,
            },
          ],
        };
        if (azure) {
          const prepared = buildAzureOpenAiLiteLlmRequest(body, azure);
          if (!prepared) throw Error("Invalid Azure planner");
          body = prepared.body;
        } else if (personal) {
          const { prepareLiteLlmRuntimeRequest } = await import(
            "@/modules/model-providers/server/runtime-credentials"
          );
          const prepared = prepareLiteLlmRuntimeRequest(body, personal);
          if (!prepared.ok) throw Error("Unsupported planner");
          body = prepared.body;
        }
        const result = await createLiteLlmClient({ config, signal }).chatCompletions<{
          choices: { message: { content: string } }[];
        }>(body, { modelAlias, provider, model });
        text = result.data.choices[0]?.message.content;
      }
      if (!text) throw Error("Missing plan");
      if (target.segment) {
        const { segments } = segmentPlanSchema.parse(JSON.parse(text));
        if (!visual || segments.length !== 1) throw Error("Missing segment.");
        visual.checkSegment(segments[0].label);
        return Buffer.from(text);
      }
      const checked = validateAndNormalizeSequencePlan(JSON.parse(text), new Set());
      if (!checked.success || checked.plan.frames.length !== 2) throw Error("Inconclusive plan");
      visual?.checkTitle(checked.plan.title);
      return Buffer.from(text);
    }
    if (!entry.image) throw Error("Missing image adapter");
    const { count, aspectRatio, thinking, imageSize, schema } = target.settings;
    const background = target.settings.background as "auto" | "opaque" | "transparent";
    const isolate = schema === "auto-segment";
    const cutout = schema.startsWith("canvas-") ? (schema.slice(7) as "white" | "black" | "auto") : null;
    const prompt = cutout
      ? promptForCanvasGeneration("A small blue sailboat.", true, cutout)
      : isolate
        ? "Keep only the top left tile at exactly the same position and size. Replace every other tile and the entire black stripe with pure white."
        : (visual?.prompt ?? "A blue sailboat isolated on a simple background.");
    const results: Buffer[] = [];
    let transformRequestBody;
    if (azure) {
      transformRequestBody = (body: Record<string, unknown>) => {
        const prepared = buildAzureOpenAiImageLiteLlmRequest(body, azure);
        if (!prepared) throw Error("Invalid Azure renderer");
        return prepared.body;
      };
    } else if (personal) {
      const { prepareLiteLlmImageRuntimeRequest } = await import(
        "@/modules/model-providers/server/runtime-credentials"
      );
      const prepared = prepareLiteLlmImageRuntimeRequest(personal);
      if (!("transformRequestBody" in prepared)) throw Error("Unsupported renderer");
      transformRequestBody = prepared.transformRequestBody;
    }
    for (let index = 0; index < count; index++) {
      signal.throwIfAborted();
      let urls: string[];
      if (direct) {
        const parts = await gemini(
          prompt,
          createGeminiGenerateContentConfig({
            model: entry.image.legacyModelId,
            aspectRatio,
            imageSize,
            thinking: isolate ? "fast" : thinking,
          }),
        );
        urls = parts.flatMap(({ inlineData: d }) => (d?.data ? [`data:${d.mimeType};base64,${d.data}`] : []));
      } else {
        if (config.status !== "configured") throw Error("Missing gateway");
        const result = await generateLiteLlmImage({
          config,
          signal,
          modelAlias,
          provider,
          model,
          prompt,
          referenceImages: images,
          transformRequestBody,
          taskLabel: isolate ? "auto-segment-isolation" : undefined,
          settings: isolate
            ? {
                legacyModel: "auto-segment-mask",
                count: 1,
                thinking: "balanced",
                aspectRatio: "auto",
                imageSize: "source-aligned",
                schema: "auto-segment-mask",
              }
            : {
                legacyModel: entry.image.legacyModelId,
                count,
                thinking,
                aspectRatio,
                imageSize,
                schema: cutout ? "canvas" : schema,
              },
          intent: isolate
            ? undefined
            : {
                modelAlias,
                feature: schema.startsWith("canvas") ? "canvas-generation" : "standalone-generate",
                prompt,
                count: 1,
                aspectRatio,
                outputSize: imageSize,
                background,
                referenceImages: images,
                reasoning: provider === "gemini" ? thinking : undefined,
                quality: provider === "gemini" ? undefined : "auto",
              },
        });
        urls = result.images.map((image) => image.dataUrl);
      }
      const side = Number(imageSize[0]) * 1024;
      const [width, height] = imageSize === "auto" ? [0, 0] : imageSize.split("x").map(Number);
      const bytes = await checkImage(
        urls,
        provider === "gemini" ? side : width,
        provider === "gemini" ? side : height,
        provider === "gemini" ? aspectRatio : "auto",
        background,
      );
      if (cutout) await checkCutout(bytes, cutout);
      await visual?.checkEdit(bytes, isolate);
      results.push(bytes);
    }
    return Buffer.concat(results);
  });
}
