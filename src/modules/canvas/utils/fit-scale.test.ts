import { describe, expect, it } from "vitest";
import { canvasFitScale } from "./fit-scale";

describe("canvas fit scale", () => {
  it("keeps a collapsed or narrow editor positive", () => {
    for (const width of [0, 60, 120, 130]) expect(canvasFitScale(width, 1080)).toBe(0.05);
  });
  it("preserves normal fitting and its maximum", () => {
    expect(canvasFitScale(660, 1080)).toBe(0.5);
    expect(canvasFitScale(2000, 1080)).toBe(1);
  });
  it("rejects invalid dimensions", () => {
    expect(canvasFitScale(500, 0)).toBe(0.05);
    expect(canvasFitScale(NaN, 1080)).toBe(0.05);
  });
});
