// @vitest-environment node
import { expect, it, vi } from "vitest";
import sharp from "sharp";
import { checkImage, matchesEvidence, verifyOperation } from "./verification";

const scope = {
  alias: "test",
  revision: "v1",
  deployment: "blue",
  gateway: "http://localhost:4000",
  operation: "text-to-image",
  parameters: "1024x1024",
};
it("requires a cost decision and checks actual dimensions before caching an operation", async () => {
  const png = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "red" } })
    .composite([{ input: Buffer.from('<svg width="64" height="64"><rect width="32" height="32"/></svg>') }])
    .png()
    .toBuffer();
  const images = ["data:image/png;base64," + png.toString("base64")];
  const invoke = vi.fn(async () => checkImage(images, 1024, 1024));
  const deny = vi.fn(async () => false);
  await expect(verifyOperation(scope, 0.08, deny, invoke)).rejects.toThrow(/consent/);
  expect(deny).toHaveBeenCalledWith(scope, 0.08);
  expect(invoke).not.toHaveBeenCalled();
  await expect(checkImage(images, 512, 512)).rejects.toThrow();
  await expect(checkImage([], 1024, 1024)).rejects.toThrow();
  await expect(checkImage([...images, ...images], 1024, 1024)).rejects.toThrow();
  const proof = await verifyOperation(scope, 0.08, async () => true, invoke);
  expect(matchesEvidence(scope, [proof])).toBe(true);
  for (const key of Object.keys(scope)) {
    expect(matchesEvidence({ ...scope, [key]: "changed" }, [proof])).toBe(false);
  }
  expect(matchesEvidence(scope, [{ ...scope, verified: true }])).toBe(false);
});
