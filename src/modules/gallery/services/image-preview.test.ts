import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { galleryImagePreview, galleryPreviewWidth } from "./image-preview";

// Next loads its own native image library first. On Windows, incompatible
// versions can break Gallery resizing even when each works in isolation.
const requireFromApp = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  createRequire(require.resolve("next"))("sharp");
  return require;
});

let sequence = 0;
const identity = () => ({ owner: "owner", image: `fixture-${++sequence}`, source: { objectKey: "original" } });
const { pngFixture } = requireFromApp("../../../../scripts/local-generation/png-fixture.mjs");
const png = (): Buffer => pngFixture({ width: 100, height: 50 });
const source = (bytes: Buffer) => new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/png" } });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("authorized Gallery previews", () => {
  it("measures original and 640px preview bytes on the same deterministic raster", async () => {
    const data = Buffer.alloc(1536 * 1024 * 3); let seed = 12345;
    for (let i = 0; i < data.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; data[i] = seed >>> 24; }
    const original = await sharp(data, { raw: { width: 1536, height: 1024, channels: 3 } }).png().toBuffer();
    const copy = Buffer.from(original);
    const load = vi.fn(async () => source(original));
    const id = identity();
    const preview = await galleryImagePreview(id, 640, load);
    const bytes = Buffer.from(await preview.arrayBuffer());
    const metadata = await sharp(bytes).metadata();
    expect(preview.status).toBe(200);
    expect(metadata).toMatchObject({ format: "webp", width: 640, height: 427 });
    expect(bytes.length).toBeLessThan(original.length / 5);
    expect(original.equals(copy)).toBe(true);
    await galleryImagePreview(id, 640, load);
    expect(load).toHaveBeenCalledOnce();
    process.stdout.write(JSON.stringify({ fixture: "1536x1024 deterministic RGB PNG", originalBytes: original.length, previewBytes: bytes.length, repeatedOriginalReads: load.mock.calls.length }) + "\n");
  });
  it("deduplicates concurrent previews but separates owners, source identity and sizes", async () => {
    const bytes = png(); const load = vi.fn(async () => source(bytes)); const id = identity();
    const responses = await Promise.all([galleryImagePreview(id, 320, load), galleryImagePreview(id, 320, load)]);
    expect(load).toHaveBeenCalledOnce();
    expect(responses[0].status).toBe(200);
    expect(responses[0].headers.get("Cache-Control")).toBe("private, no-store");
    expect(responses[0].headers.get("Vary")).toBe("Cookie, Authorization");
    expect(await responses[0].arrayBuffer()).toEqual(await responses[1].arrayBuffer());
    await galleryImagePreview({ ...id, owner: "other" }, 320, load);
    await galleryImagePreview({ ...id, source: { objectKey: "replacement" } }, 320, load);
    await galleryImagePreview(id, 640, load);
    expect(load).toHaveBeenCalledTimes(4);
  });
  it("expires previews after 60 seconds and preserves original responses", async () => {
    const bytes = png(); const load = vi.fn(async () => source(bytes)); const id = identity();
    await galleryImagePreview(id, 320, load); const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_001);
    await galleryImagePreview(id, 320, load); expect(load).toHaveBeenCalledTimes(2);
    const original = source(bytes);
    expect(await galleryImagePreview(id, undefined, async () => original)).toBe(original);
    expect(Buffer.from(await original.arrayBuffer()).equals(bytes)).toBe(true);
  });
  it("does not cache missing originals or malformed/vector inputs", async () => {
    const id = identity(); const missing = vi.fn(async () => Response.json({ error: "missing" }, { status: 404 }));
    expect((await galleryImagePreview(id, 320, missing)).status).toBe(404);
    expect((await galleryImagePreview(id, 320, missing)).status).toBe(404);
    expect(missing).toHaveBeenCalledTimes(2);
    const svg = vi.fn(async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    expect((await galleryImagePreview(identity(), 320, svg)).status).toBe(415);
    const truncated = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    expect((await galleryImagePreview(identity(), 320, async () => source(truncated))).status).toBe(422);
  });
  it("rejects oversized sources before reading declared bodies and caps decoded pixels", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    const result = await galleryImagePreview(identity(), 320, async () => new Response(body, { headers: { "Content-Length": String(32 * 1024 * 1024 + 1) } }));
    expect(result.status).toBe(413); expect(cancel).toHaveBeenCalledOnce();
    const huge = await sharp({ create: { width: 4097, height: 4096, channels: 3, background: "white" } }).png().toBuffer();
    expect((await galleryImagePreview(identity(), 320, async () => source(huge))).status).toBe(422);
  });
  it("allows two active source loads and at most sixteen queued previews", async () => {
    const bytes = png(); let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const load = vi.fn(async () => { await gate; return source(bytes); });
    const work = Array.from({ length: 18 }, () => galleryImagePreview(identity(), 320, load));
    expect(load).toHaveBeenCalledTimes(2);
    expect((await galleryImagePreview(identity(), 320, load)).status).toBe(503);
    release(); expect((await Promise.all(work)).every(response => response.status === 200)).toBe(true);
    expect(load).toHaveBeenCalledTimes(18);
  });
  it("accepts only fixed preview sizes and rejects duplicate/arbitrary parameters", () => {
    expect(galleryPreviewWidth(new Request("http://localhost/content"))).toBeUndefined();
    expect(galleryPreviewWidth(new Request("http://localhost/content?preview=640"))).toBe(640);
    for (const query of ["preview=1", "preview=640&preview=320", "preview=https://example.com", "preview="]) {
      expect(() => galleryPreviewWidth(new Request(`http://localhost/content?${query}`))).toThrow("Invalid preview");
    }
  });
  it("resizes JPEG/WebP without cropping or enlarging small originals", async () => {
    for (const format of ["jpeg", "webp"] as const) {
      const bytes = await sharp({ create: { width: 120, height: 240, channels: 3, background: "red" } }).toFormat(format).toBuffer();
      const result = await galleryImagePreview(identity(), 320, async () => source(bytes));
      expect(await sharp(Buffer.from(await result.arrayBuffer())).metadata()).toMatchObject({ format: "webp", width: 120, height: 240 });
    }
  });
  it("bounds streamed input even without a declared length", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(32 * 1024 * 1024 + 1)); }, cancel,
    });
    expect((await galleryImagePreview(identity(), 320, async () => new Response(body))).status).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("cancels a stalled source body after fifteen seconds", async () => {
    vi.useFakeTimers(); const cancel = vi.fn();
    const result = galleryImagePreview(identity(), 320, async () => new Response(new ReadableStream({ cancel })));
    await vi.advanceTimersByTimeAsync(15_001);
    expect((await result).status).toBe(504); expect(cancel).toHaveBeenCalledOnce();
  });
});
