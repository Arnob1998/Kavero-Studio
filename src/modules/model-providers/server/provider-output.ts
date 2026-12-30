import type { Part } from "@google/genai";
import sharp from "sharp";

type ProviderImage = { mimeType: string; dataUrl: string };

class NoImage extends Error {
  readonly #text: string;
  constructor(text: string) {
    super("The model did not return an image.");
    this.#text = text;
  }
  get explanation() { return this.#text; }
}

// Preserve the text-only response without checkpointing an empty variant as received.
export function textOnlyFailure(results: PromiseSettledResult<unknown>[], warnings: string[]) {
  const explanations: string[] = [];
  for (const result of results) {
    if (result.status !== "rejected" || !(result.reason instanceof NoImage)) return null;
    if (result.reason.explanation) explanations.push(result.reason.explanation);
  }
  return Response.json({
    error: explanations.join("\n\n") || "The model did not return an image.",
    details: { warnings },
  }, { status: 500 });
}

export function checkedGeminiVariant(parts: Part[], text: string, variant: number) {
  const images = parts.flatMap(({ thought, inlineData }) => {
    if (thought || !inlineData) return [];
    const mimeType = inlineData.mimeType ?? "image/png";
    return [{ mimeType, dataUrl: `data:${mimeType};base64,${inlineData.data ?? ""}` }];
  });
  return checkedImageVariant({ text, images }, variant);
}

async function checkImage({ mimeType, dataUrl }: ProviderImage) {
  const prefix = `data:${mimeType};base64,`;
  if (!dataUrl.startsWith(prefix) || dataUrl.length > 45_000_000) throw new Error("Invalid provider image.");
  const encoded = dataUrl.slice(prefix.length);
  const bytes = Buffer.from(encoded, "base64");
  const raster = (mimeType === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    || (mimeType === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    || (mimeType === "image/webp" && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP");
  if (!raster || bytes.toString("base64") !== encoded) throw new Error("Invalid provider image.");

  const image = sharp(bytes, { limitInputPixels: 16_777_216, failOn: "warning" });
  const metadata = await image.metadata();
  if ((metadata.pages ?? 1) > 1) throw new Error("Animated provider image.");
  // Reading the header alone accepts truncated files. Decode before recording a receipt.
  await image.greyscale().raw().toBuffer();
}

export async function checkedImageVariant(
  result: { text: string; images: readonly ProviderImage[] },
  variant: number,
) {
  if (!result.images.length) throw new NoImage(result.text);
  for (const image of result.images) await checkImage(image);
  return {
    text: result.text,
    images: result.images.map(({ mimeType, dataUrl }, index) => ({
      id: `${Date.now()}-${variant}-${index}`,
      variant: variant + 1,
      mimeType,
      dataUrl,
      text: result.text,
    })),
  };
}
