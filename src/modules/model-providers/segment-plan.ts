import { z } from "zod";

export const categoryKeys = [
  "background",
  "people",
  "products",
  "objects",
  "text_graphics",
  "other",
] as const;

export const segmentPlanSchema = z.object({
  segments: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        label: z.string().trim().min(1).max(80),
        category: z.enum(categoryKeys),
        elementType: z.string().trim().min(1).max(80).optional(),
        location: z.string().trim().min(1).max(120),
        visualIdentity: z.string().trim().min(1).max(220),
        nearbyAnchors: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
        bounds: z
          .object({
            x: z.coerce.number().min(0).max(1),
            y: z.coerce.number().min(0).max(1),
            width: z.coerce.number().min(0).max(1),
            height: z.coerce.number().min(0).max(1),
          })
          .optional(),
        description: z.string().trim().min(1).max(500),
        exclude: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
        isolationPrompt: z.string().trim().min(1).max(900),
        confidence: z.coerce.number().min(0).max(1).optional(),
      }),
    )
    .max(18),
});
