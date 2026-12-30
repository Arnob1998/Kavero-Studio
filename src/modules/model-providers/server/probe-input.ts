import { z } from "zod";
import { getCatalogModelFacts } from "../catalog";
import { standardRender, type Target } from "./operation-evidence";

export const probeInput = z
  .object({
    alias: z.string().trim().min(1).max(200),
    operation: z.enum([
      "text-to-image",
      "canvas",
      "canvas-white",
      "canvas-black",
      "canvas-auto",
      "plan",
      "segment-plan",
      "auto-segment",
    ]),
    imageSize: z.string().max(20).optional(),
    aspectRatio: z.string().max(12).default("auto"),
    count: z.number().int().min(1).max(16).default(1),
    background: z.enum(["auto", "opaque", "transparent"]).default("auto"),
    types: z
      .array(z.enum(["image/png", "image/jpeg", "image/webp"]))
      .max(4)
      .default([]),
    confirmation: z.string().uuid().optional(),
  })
  .strict();

export function verificationTarget(input: z.infer<typeof probeInput>): Target {
  const { alias, types, count, aspectRatio, background } = input;
  if (input.operation === "plan" || input.operation === "segment-plan")
    return {
      operation: "plan",
      segment: input.operation === "segment-plan",
      alias,
      references: types.length,
      types,
    };
  const image = getCatalogModelFacts(alias)?.image;
  return {
    alias,
    operation: "text-to-image",
    settings: {
      ...standardRender,
      count,
      aspectRatio,
      background,
      schema:
        input.operation === "auto-segment"
          ? "auto-segment"
          : input.operation.startsWith("canvas")
            ? input.operation
            : "none",
      imageSize: input.imageSize ?? image?.size.defaultSize ?? "1K",
      thinking: image?.provider === "gemini" ? "balanced" : "provider-managed",
      referenceImages: types.map((mimeType) => ({ mimeType })),
    },
  };
}
