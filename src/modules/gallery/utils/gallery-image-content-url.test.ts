import { describe, expect, it } from "vitest";
import { getGalleryImageContentUrl, getGalleryImagePreviewUrl } from "./gallery-image-content-url";

describe("getGalleryImageContentUrl", () => {
  it("keeps preview URLs separate from original downloads", () => {
    expect(getGalleryImagePreviewUrl("image 1/2")).toBe("/api/gallery/images/image%201%2F2/content?preview=640");
    expect(getGalleryImageContentUrl("image 1/2")).not.toContain("preview=");
  });
  it("returns the provider-neutral generated image content route", () => {
    expect(getGalleryImageContentUrl("image 1/2")).toBe(
      "/api/gallery/images/image%201%2F2/content",
    );
  });
});
