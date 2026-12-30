import { createHash } from "node:crypto";
import { z } from "zod";

const scopeSchema = z.object({
  alias: z.string().min(1),
  revision: z.string().trim().min(1),
  deployment: z.string().trim().min(1),
  gateway: z.string().min(1),
  operation: z.string().min(1),
  parameters: z.string().min(1),
});
export type VerificationScope = z.infer<typeof scopeSchema>;
const receipt = z.object({
  version: z.literal(1),
  scope: scopeSchema,
  output: z.string().regex(/^[a-f0-9]{64}$/),
});
export function matchesEvidence(scope: VerificationScope, records: unknown) {
  if (!Array.isArray(records)) return false;
  const expected = JSON.stringify(scopeSchema.parse(scope));
  return records.some((record) => {
    const parsed = receipt.safeParse(record);
    return parsed.success && JSON.stringify(parsed.data.scope) === expected;
  });
}

export async function verifyOperation(
  scope: VerificationScope,
  estimateUSD: number,
  confirm: (target: VerificationScope, estimate: number) => Promise<boolean>,
  runAndValidate: () => Promise<Buffer>,
) {
  scopeSchema.parse(scope);
  if (!Number.isFinite(estimateUSD) || estimateUSD <= 0 || (await confirm(scope, estimateUSD)) !== true) {
    throw Error("A positive cost estimate and explicit consent are required.");
  }
  const result = await runAndValidate();
  if (!result.length) throw Error("Inconclusive result");
  return receipt.parse({ version: 1, scope, output: createHash("sha256").update(result).digest("hex") });
}

export async function checkImage(
  images: string[],
  width: number,
  height: number,
  ratio = "auto",
  background = "auto",
) {
  const image = images[0];
  if (
    images.length !== 1 ||
    !image ||
    image.length > 45000000 ||
    !/^data:image\/(png|jpeg|webp);base64,/.test(image)
  )
    throw Error("Expected one image");
  const bytes = Buffer.from(image.slice(image.indexOf(",") + 1), "base64");
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(bytes, { limitInputPixels: 16777216, failOn: "warning" })
    .flatten()
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (background !== "auto") {
    const alpha = await sharp(bytes, { limitInputPixels: 16777216 })
      .ensureAlpha()
      .extractChannel("alpha")
      .raw()
      .toBuffer();
    const clear = alpha.filter((value) => value < 16).length;
    if (
      background === "transparent"
        ? clear < alpha.length / 100 || !alpha.some((value) => value > 240)
        : alpha.some((value) => value < 255)
    )
      throw Error("Inconclusive background.");
  }
  const [x, y] = ratio.split(":").map(Number);
  const matchesShape =
    width === 0
      ? Math.min(info.width, info.height) >= 512
      : ratio === "auto" || ratio === "1:1"
        ? info.width === width && info.height === height
        : x &&
          y &&
          Math.abs(info.width / info.height / (x / y) - 1) < 0.04 &&
          Math.abs((info.width * info.height) / (width * height) - 1) < 0.16;
  if (!matchesShape || !data.some((value) => value !== data[0])) {
    throw Error("Output did not demonstrate the selected dimensions and visible content.");
  }
  return bytes;
}

export async function checkCutout(bytes: Buffer, preference: "black" | "white" | "auto") {
  const { default: sharp } = await import("sharp");
  const pixels = await sharp(bytes, { limitInputPixels: 16777216 })
    .flatten()
    .toColourspace("srgb")
    .resize(96, 96, { fit: "fill" })
    .raw()
    .toBuffer();
  const expected = preference === "auto" ? (pixels[0] > 127 ? 255 : 0) : preference === "white" ? 255 : 0;
  let subject = 0;
  for (let y = 0; y < 96; y++)
    for (let x = 0; x < 96; x++) {
      const i = (y * 96 + x) * 3;
      const contrast = Math.max(...[0, 1, 2].map((channel) => Math.abs(pixels[i + channel] - expected)));
      if ((x < 3 || x >= 93 || y < 3 || y >= 93) && contrast > 12) throw Error("Uneven cutout background.");
      if (contrast > 45) subject++;
    }
  if (subject < 90) throw Error("No distinct subject on background.");
}
