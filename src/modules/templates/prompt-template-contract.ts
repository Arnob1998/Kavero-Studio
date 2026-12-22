import { z } from "zod";
import { maxPromptReferenceImageBytes, maxPromptReferenceImages } from "./prompt-template-limits";

const mimeType = z.enum(["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"]);
const referenceImage = z.object({
  assetId: z.string().uuid().optional(),
  dataUrl: z.string().max(Math.ceil(maxPromptReferenceImageBytes / 3) * 4 + 128).optional(),
  src: z.string().min(1).max(2048).optional(),
  mimeType,
  name: z.string().min(1).max(255),
  size: z.number().int().min(0).max(maxPromptReferenceImageBytes),
}).superRefine((image, context) => {
  if (!image.dataUrl && !image.src && !image.assetId) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "An image source is required." });
  }
  if (image.dataUrl) {
    const prefix = `data:${image.mimeType};base64,`;
    const bytes = image.dataUrl.slice(prefix.length);
    const decodedSize = Math.floor(bytes.length * 3 / 4) - (bytes.endsWith("==") ? 2 : bytes.endsWith("=") ? 1 : 0);
    if (!image.dataUrl.startsWith(prefix) || !/^[A-Za-z0-9+/]+={0,2}$/.test(bytes)
      || bytes.length % 4 !== 0 || decodedSize > maxPromptReferenceImageBytes) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid or oversized reference image." });
    }
  }
});

export const promptTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(12000),
  thumbnailIcon: z.object({
    name: z.string().trim().min(1).max(80),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    version: z.literal(1).default(1),
  }).nullable().optional(),
  referenceImages: z.array(referenceImage).max(maxPromptReferenceImages).optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const promptTemplateSummaryColumns = "id, name, prompt, thumbnail_icon, sort_order, created_at, updated_at";
export const promptTemplateColumns = `${promptTemplateSummaryColumns}, reference_images`;
export const updatePromptTemplateSchema = promptTemplateSchema.partial().extend({
  expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
});
