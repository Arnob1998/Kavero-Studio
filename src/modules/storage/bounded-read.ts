export class StorageReadLimitError extends Error {
  constructor(readonly status: 413 | 408 | 503 = 413) {
    super(status === 413 ? "Source image exceeds the configured input allowance." : "Source image reading is unavailable or timed out.");
    this.name = "StorageReadLimitError";
  }
}

/** Bounds actual bytes before concatenation. No materializing fallback for streams. */
export async function readBoundedStorageData(data: unknown, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new StorageReadLimitError(503);
  if (signal?.aborted) throw new StorageReadLimitError(408);
  if (data instanceof Uint8Array || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
    if (bytes.byteLength > maxBytes) throw new StorageReadLimitError();
    return bytes;
  }
  if (data instanceof Blob) {
    if (data.size > maxBytes) throw new StorageReadLimitError();
    data = data.stream();
  }
  if (!data || typeof data !== "object" || !("getReader" in data) || typeof data.getReader !== "function") throw new StorageReadLimitError(503);
  const reader = (data as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  const stop = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", stop, { once: true });
  let rejectAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = () => reject(new StorageReadLimitError(408));
    if (signal?.aborted) rejectAbort(); else signal?.addEventListener("abort", rejectAbort, { once: true });
  });
  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), aborted]);
      if (signal?.aborted) throw new StorageReadLimitError(408);
      if (chunk.done) break;
      if (!ArrayBuffer.isView(chunk.value)) throw new StorageReadLimitError(503);
      const bytes = new Uint8Array(chunk.value.buffer as ArrayBuffer, chunk.value.byteOffset, chunk.value.byteLength);
      size += bytes.byteLength;
      if (size > maxBytes) { stop(); throw new StorageReadLimitError(); }
      chunks.push(bytes);
    }
    const result = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
    return result;
  } finally {
    signal?.removeEventListener("abort", stop);
    if (rejectAbort) signal?.removeEventListener("abort", rejectAbort);
    try { reader.releaseLock(); } catch { /* Aborted transports may still be settling. */ }
  }
}
