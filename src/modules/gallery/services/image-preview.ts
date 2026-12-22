import { createHash } from "node:crypto";
import sharp from "sharp";

const MAX_SOURCE_BYTES = 32 * 1024 * 1024;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const CACHE_TTL_MS = 60_000;
type Preview = { bytes: Buffer } | { failure: Response };
const cache = new Map<string, { bytes: Buffer; expires: number }>();
const pending = new Map<string, Promise<Preview>>();
let cacheBytes = 0;
let active = 0;
const queue: (() => void)[] = [];

export function galleryPreviewWidth(request: Request): 320 | 640 | undefined {
  const values = new URL(request.url).searchParams.getAll("preview");
  if (!values.length) return undefined;
  if (values.length !== 1 || !["320", "640"].includes(values[0])) throw new Error("Invalid preview size.");
  return Number(values[0]) as 320 | 640;
}

/** Call only after current owner/row/provider authorization, including on cache hits. */
export async function galleryImagePreview(
  identity: { owner: string; image: string; source: unknown },
  width: 320 | 640 | undefined,
  loadOriginal: () => Promise<Response>,
): Promise<Response> {
  if (!width) return loadOriginal();
  const key = createHash("sha256").update(JSON.stringify([identity, width, "webp-v1-q75"])).digest("hex");
  for (const [id, item] of cache) {
    if (item.expires <= Date.now()) { cache.delete(id); cacheBytes -= item.bytes.length; }
  }
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return response(hit.bytes); }
  let job = pending.get(key);
  if (!job) {
    if (active >= 2 && queue.length >= 16) return failure("Preview service is busy. Try again shortly.", 503);
    job = render(width, loadOriginal).then(result => {
      if ("bytes" in result && result.bytes.length <= 1024 * 1024) {
        while (cache.size >= 256 || cacheBytes + result.bytes.length > MAX_CACHE_BYTES) {
          const first = cache.entries().next().value;
          if (!first) break;
          cache.delete(first[0]); cacheBytes -= first[1].bytes.length;
        }
        cache.set(key, { bytes: result.bytes, expires: Date.now() + CACHE_TTL_MS });
        cacheBytes += result.bytes.length;
      }
      return result;
    }).finally(() => pending.delete(key));
    pending.set(key, job);
  }
  const result = await job;
  return "bytes" in result ? response(result.bytes) : result.failure.clone();
}

async function render(width: number, loadOriginal: () => Promise<Response>): Promise<Preview> {
  if (active >= 2) await new Promise<void>(resolve => queue.push(resolve));
  else active++;
  try {
    const original = await loadOriginal();
    if (!original.ok) return { failure: original };
    const bytes = await readBounded(original);
    // Reject vector/animated input before decoding; previews never fetch external URLs.
    const raster = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      || (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
      || (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP");
    if (!raster) return { failure: failure("This image format has no preview. Download the original instead.", 415) };
    const image = sharp(bytes, { limitInputPixels: 16_777_216, failOn: "error" });
    const metadata = await image.metadata();
    if ((metadata.pages ?? 1) > 1) return { failure: failure("Animated images have no preview. Download the original instead.", 415) };
    const output = await image.rotate().resize({ width, height: width, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 75, effort: 3 }).timeout({ seconds: 10 }).toBuffer();
    return { bytes: output };
  } catch (error) {
    return { failure: failure(error instanceof SourceLimitError ? error.message : "Unable to create image preview. The original is unchanged.", error instanceof SourceLimitError ? error.status : 422) };
  } finally {
    const next = queue.shift();
    if (next) next(); else active--;
  }
}

class SourceLimitError extends Error { constructor(message: string, public status: number) { super(message); } }
async function readBounded(original: Response): Promise<Buffer> {
  if (Number(original.headers.get("Content-Length")) > MAX_SOURCE_BYTES) {
    void original.body?.cancel().catch(() => {});
    throw new SourceLimitError("Image is too large for a preview. Download the original instead.", 413);
  }
  if (!original.body) throw new Error("Missing image body.");
  const reader = original.body.getReader();
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new SourceLimitError("Preview source timed out. Try again shortly.", 504)); void reader.cancel().catch(() => {}); }, 15_000);
  });
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const chunk = await Promise.race([reader.read(), deadline]);
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > MAX_SOURCE_BYTES) { void reader.cancel().catch(() => {}); throw new SourceLimitError("Image is too large for a preview. Download the original instead.", 413); }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, size);
  } finally { clearTimeout(timer!); }
}

function response(bytes: Buffer) {
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/webp", "Content-Length": String(bytes.length),
    "Cache-Control": "private, no-store", "Vary": "Cookie, Authorization", "X-Content-Type-Options": "nosniff" } });
}
function failure(error: string, status: number) { return Response.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } }); }
