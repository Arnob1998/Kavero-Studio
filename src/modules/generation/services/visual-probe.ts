import { randomInt } from "node:crypto";
import sharp from "sharp";

const palette = ["red", "green", "blue", "yellow", "magenta", "cyan"] as const;
const rgb = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 255],
  [0, 255, 255],
];

// Only the generated pixels carry the answer. Never send a customer's references to a probe.
export async function visualProbe(types: string[]) {
  const answers: number[] = [];
  const images = [];
  for (const mimeType of types) {
    const colors = palette.map((_, index) => index);
    for (let i = colors.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [colors[i], colors[j]] = [colors[j], colors[i]];
    }
    answers.push(...colors);
    const surface = sharp({
      create: { width: 1024, height: 1024, channels: 3, background: "black" },
    }).composite(
      colors.map((color, i) => {
        const [r, g, b] = rgb[color];
        return {
          input: { create: { width: 340, height: 384, channels: 3 as const, background: { r, g, b } } },
          left: (i % 3) * 340,
          top: Math.floor(i / 3) * 384,
        };
      }),
    );
    const data = await (
      mimeType === "image/jpeg" ? surface.jpeg() : mimeType === "image/webp" ? surface.webp() : surface.png()
    ).toBuffer();
    images.push({ mimeType, dataUrl: `data:${mimeType};base64,${data.toString("base64")}` });
  }
  return {
    images,
    prompt:
      "Place all input panels side by side in order, filling the output. Keep each panel's six colored tiles in their exact positions. Replace the bottom black stripe with pure white.",
    instruction:
      "Set the title to the tile colors in reading order, panel by panel, skipping the black stripe. Use only red, green, blue, yellow, magenta, cyan separated by spaces.",
    checkSegment(label: string) {
      if (label.trim().toLowerCase() !== palette[answers[0]]) throw Error("Incorrect tile identification.");
    },
    checkTitle(title: string) {
      if (title.trim().toLowerCase().split(/\s+/).join(" ") !== answers.map((i) => palette[i]).join(" ")) {
        throw Error("The planner did not demonstrate image input.");
      }
    },
    async checkEdit(bytes: Buffer, isolate = false) {
      const width = 96 * types.length;
      const pixels = await sharp(bytes)
        .removeAlpha()
        .toColourspace("srgb")
        .resize(width, 96, { fit: "fill" })
        .raw()
        .toBuffer();
      function sample(x: number, y: number, expected: number[]) {
        const offset = (y * width + x) * 3;
        if (expected.some((value, i) => Math.abs(pixels[offset + i] - value) > 75))
          throw Error("Inconclusive reference edit.");
      }
      answers.forEach((color, i) => {
        const x = Math.floor(i / 6) * 96 + (i % 3) * 32 + 16;
        sample(x, i % 6 < 3 ? 18 : 54, isolate && i !== 0 ? [255, 255, 255] : rgb[color]);
        sample(x, 84, [255, 255, 255]);
      });
    },
  };
}
