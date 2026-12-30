import { z } from "zod";
import { SEQUENCE_PRODUCT_LIMITS } from "./limits";
import { sequencePlanDraftSchema, sequencePlannerReferenceSchema } from "./planner-schema";

export const freezeSequenceRunSchema = z.object({
  goal: z.string().trim().min(1).max(12000),
  plannerModelAlias: z.string().trim().min(1).max(200),
  imageModelAlias: z.string().trim().min(1).max(200),
  plannerCallsUsed: z.number().int().min(1).max(SEQUENCE_PRODUCT_LIMITS.maximumPlannerCalls),
  revision: z.number().int().min(1).max(1000),
  plan: sequencePlanDraftSchema,
  references: z.array(sequencePlannerReferenceSchema).max(8),
}).superRefine((input, context) => {
  const referenceIds = new Set(input.references.map((reference) => reference.id));
  if (referenceIds.size !== input.references.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["references"], message: "Reference IDs must be unique." });
  }
  const frameIds = new Set<string>();
  for (const [index, frame] of input.plan.frames.entries()) {
    if (frameIds.has(frame.id)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan", "frames", index, "id"], message: "Frame IDs must be unique." });
    }
    if (frame.referenceIds.some((id) => !referenceIds.has(id))) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan", "frames", index, "referenceIds"], message: "Frame references must exist in the approved input set." });
    }
    if (frame.dependencies.some((id) => !frameIds.has(id))) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan", "frames", index, "dependencies"], message: "Dependencies must point to earlier frames." });
    }
    frameIds.add(frame.id);
  }
  const totalBytes = input.references.reduce((total, reference) => total + reference.byteSize, 0);
  if (totalBytes > SEQUENCE_PRODUCT_LIMITS.maximumTotalUploadBytes) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["references"], message: "Sequence references exceed the total byte limit." });
  }
});

export type FreezeSequenceRunInput = z.infer<typeof freezeSequenceRunSchema>;

const sequenceRunActionBase = z.object({
  sequenceId: z.string().uuid(),
  expectedVersion: z.number().int().min(1),
});

const frameRenderSchema = z.object({
  count: z.literal(1),
  schema: z.literal("none"),
  thinking: z.string().min(1).max(64),
  aspectRatio: z.string().min(1).max(64),
  imageSize: z.string().min(1).max(64),
  quality: z.string().min(1).max(64),
  background: z.enum(["auto", "opaque", "transparent"]),
  referenceImages: z.array(sequencePlannerReferenceSchema.pick({ id: true, mimeType: true })).max(8),
});

export const sequenceRunActionSchema = z.discriminatedUnion("action", [
  sequenceRunActionBase.extend({ action: z.literal("start") }),
  sequenceRunActionBase.extend({
    action: z.literal("attempt-start"),
    render: frameRenderSchema,
    frameId: z.string().trim().min(1).max(80),
    attemptId: z.string().uuid(),
    replacesOutputId: z.string().uuid().nullable().optional(),
  }),
  sequenceRunActionBase.extend({
    action: z.literal("attempt-success"),
    attemptId: z.string().uuid(),
    generatedImageId: z.string().uuid(),
    modelAlias: z.string().trim().min(1).max(200),
    prompt: z.string().trim().min(1).max(12000),
    referenceIds: z.array(z.string().trim().min(1).max(80)).max(8),
    sourceOutputIds: z.array(z.string().uuid()).max(8),
  }),
  sequenceRunActionBase.extend({
    action: z.literal("attempt-failure"),
    attemptId: z.string().uuid(),
    errorCode: z.string().trim().min(1).max(80),
    retryable: z.boolean(),
  }),
  sequenceRunActionBase.extend({ action: z.literal("cancel") }),
  sequenceRunActionBase.extend({ action: z.literal("resume") }),
  sequenceRunActionBase.extend({ action: z.literal("keep-previous") }),
  sequenceRunActionBase.extend({ action: z.literal("recover") }),
  sequenceRunActionBase.extend({
    action: z.literal("regenerate"),
    mode: z.enum(["from-frame", "affected-reference"]),
    frameId: z.string().trim().min(1).max(80).optional(),
    referenceId: z.string().trim().min(1).max(80).optional(),
  }),
  sequenceRunActionBase.extend({
    action: z.literal("replace-reference"),
    referenceId: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(160),
    dataUrl: z.string().min(1).max(Math.ceil(SEQUENCE_PRODUCT_LIMITS.maximumUploadBytes * 4 / 3) + 100),
    mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"]),
    byteSize: z.number().int().positive().max(SEQUENCE_PRODUCT_LIMITS.maximumUploadBytes),
  }),
]);

export type SequenceRunActionInput = z.infer<typeof sequenceRunActionSchema>;
