import { describe, expect, it } from "vitest";
import { promptTemplateSchema, promptTemplateSummaryColumns } from "./prompt-template-contract";
import { maxPromptReferenceImages } from "./prompt-template-limits";

const image = { name: "ref.png", mimeType: "image/png", size: 3, dataUrl: "data:image/png;base64,AAAA" };
const prompt = { name: "Saved prompt", prompt: "Paint the scene." };

describe("prompt library validation", () => {
  it("matches the existing fourteen-reference library capacity", () => {
    expect(maxPromptReferenceImages).toBe(14);
    expect(promptTemplateSchema.safeParse({ ...prompt, referenceImages: Array(14).fill(image) }).success).toBe(true);
    expect(promptTemplateSchema.safeParse({ ...prompt, referenceImages: Array(15).fill(image) }).success).toBe(false);
  });
  it("rejects missing sources, unsupported types and oversized references", () => {
    for (const reference of [
      { ...image, dataUrl: undefined },
      { ...image, mimeType: "text/html" },
      { ...image, size: 8 * 1024 * 1024 },
      { ...image, dataUrl: "data:image/jpeg;base64,AAAA" },
      { ...image, dataUrl: "data:image/png;base64,!!!" },
    ]) {
      expect(promptTemplateSchema.safeParse({ ...prompt, referenceImages: [reference] }).success).toBe(false);
    }
  });
  it("keeps text-only and source-backed prompts usable", () => {
    expect(promptTemplateSchema.parse(prompt).referenceImages).toBeUndefined();
    expect(promptTemplateSchema.safeParse({ ...prompt, referenceImages: [{ ...image, dataUrl: undefined, src: "/reference.png" }] }).success).toBe(true);
    expect(promptTemplateSummaryColumns).not.toContain("reference_images");
  });
});
