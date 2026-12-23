import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createResultDesign } from "./result-details";
import { createDesign } from "@/modules/canvas/persistence/designs-repository";
import { uploadCanvasAsset } from "@/modules/assets/canvas-assets";
import { isLibraryOwner } from "@/modules/shared/library-query-cache";

vi.mock("@/modules/canvas/persistence/designs-repository", () => ({ createDesign: vi.fn() }));
vi.mock("@/modules/assets/canvas-assets", () => ({ uploadCanvasAsset: vi.fn() }));
vi.mock("@/modules/shared/library-query-cache", () => ({ isLibraryOwner: vi.fn() }));

const image = { id: "img2", variant: 2, dataUrl: "data:image/png;base64,AA==", mimeType: "image/png" };

beforeEach(() => {
  vi.mocked(isLibraryOwner).mockReturnValue(true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob(["image"]))));
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 1600, height: 2000, close: vi.fn() })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("creates an editable image layer at the original aspect ratio using the uploaded asset", async () => {
  vi.mocked(uploadCanvasAsset).mockResolvedValue({ public_url: "/api/canvas/assets/example" } as Awaited<ReturnType<typeof uploadCanvasAsset>>);
  vi.mocked(createDesign).mockResolvedValue({ id: "design123" } as Awaited<ReturnType<typeof createDesign>>);
  expect(await createResultDesign(image, "owner")).toBe("/design/design123");
  expect(uploadCanvasAsset).toHaveBeenCalledWith(expect.any(File), undefined, "owner");
  const [payload, owner] = vi.mocked(createDesign).mock.calls[0];
  expect(owner).toBe("owner");
  expect(payload).toMatchObject({ width: 1600, height: 2000 });
  expect(payload.canvas_json).not.toContain("data:image");
  expect(JSON.parse(payload.canvas_json).objects[0]).toMatchObject({
    type: "Image", src: "/api/canvas/assets/example", scaleX: 1, scaleY: 1, left: 800, top: 1000,
  });
});

it("links the saved original without copying its bytes to the asset store", async () => {
  vi.mocked(createDesign).mockResolvedValue({ id: "linked" } as Awaited<ReturnType<typeof createDesign>>);
  await createResultDesign(image, "owner", "a0c18938-97a9-4752-9d9a-86784462efe1");
  expect(uploadCanvasAsset).not.toHaveBeenCalled();
  const layer = JSON.parse(vi.mocked(createDesign).mock.calls[0][0].canvas_json).objects[0];
  expect(layer.src).toBe("/api/gallery/images/a0c18938-97a9-4752-9d9a-86784462efe1/content");
  expect(layer.kaveroAssetSrc).toBe(layer.src);
});

it("does not navigate if the account changes while the design is being saved", async () => {
  vi.mocked(uploadCanvasAsset).mockResolvedValue({ public_url: "/asset" } as Awaited<ReturnType<typeof uploadCanvasAsset>>);
  vi.mocked(createDesign).mockImplementationOnce(async () => {
    vi.mocked(isLibraryOwner).mockReturnValue(false);
    return { id: "previous-owner-design" } as Awaited<ReturnType<typeof createDesign>>;
  });
  await expect(createResultDesign(image, "owner")).rejects.toThrow("Check your account");
});

it("does not create an empty design when uploading fails", async () => {
  vi.mocked(uploadCanvasAsset).mockRejectedValue(new Error("Storage unavailable"));
  await expect(createResultDesign(image, "owner")).rejects.toThrow("Storage unavailable");
  expect(createDesign).not.toHaveBeenCalled();
});

it("stops before uploading if the active owner changes during decoding", async () => {
  vi.mocked(isLibraryOwner).mockReturnValueOnce(true).mockReturnValue(false);
  await expect(createResultDesign(image, "owner")).rejects.toThrow("Check your account");
  expect(uploadCanvasAsset).not.toHaveBeenCalled();
  expect(createDesign).not.toHaveBeenCalled();
});
