/** Operator safety settings, not per-user entitlements. */
export type GenerationExecutionSettings = {
  concurrency: number;
  deadlineMs: number;
  maxBodyBytes: number;
  maxReferenceBytes: number;
};

export class GenerationAdmissionError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function generationExecutionSettings(): GenerationExecutionSettings {
  function integer(name: string, fallback: number, maximum: number) {
    const raw = process.env[name];
    if (raw === undefined || raw === "") return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new GenerationAdmissionError(`Invalid operator setting: ${name}.`, 503);
    }
    return value;
  }
  return {
    concurrency: integer("KAVERO_GENERATION_CONCURRENCY", 2, 64),
    deadlineMs: integer("KAVERO_GENERATION_DEADLINE_MS", 90_000, 2_147_483_647),
    maxBodyBytes: integer("KAVERO_GENERATION_MAX_BODY_BYTES", 256 * 1024 * 1024, 1024 ** 3),
    maxReferenceBytes: integer("KAVERO_GENERATION_MAX_REFERENCE_BYTES", 160 * 1024 * 1024, 1024 ** 3),
  };
}

/** FIFO admission shared by requests. A signal removes queued work only.
 * Active work holds its slot until its actual promise settles, even if it ignores abort.
 */
export class GenerationScheduler {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(readonly concurrency: number) {}
  get idle() { return this.active === 0 && this.queue.length === 0; }

  run<T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const aborted = () => {
        const index = this.queue.indexOf(start);
        if (index !== -1) this.queue.splice(index, 1);
        reject(signal.reason ?? new Error("Generation cancelled before dispatch."));
      };
      const start = () => {
        signal.removeEventListener("abort", aborted);
        if (signal.aborted) { aborted(); return; }
        this.active++;
        void Promise.resolve().then(() => {
          signal.throwIfAborted();
          return task();
        }).then(resolve, reject).finally(() => {
          this.active--;
          this.drain();
        });
      };
      if (signal.aborted) { aborted(); return; }
      signal.addEventListener("abort", aborted, { once: true });
      this.queue.push(start);
      this.drain();
    });
  }

  private drain() {
    while (this.active < this.concurrency && this.queue.length) this.queue.shift()!();
  }
}

// Survives development module reloads. This is one Node process, not a distributed semaphore.
const shared = globalThis as typeof globalThis & { __kaveroGenerationScheduler?: GenerationScheduler };
function scheduler(concurrency: number) {
  const current = shared.__kaveroGenerationScheduler;
  if (current && current.concurrency !== concurrency && !current.idle) {
    throw new GenerationAdmissionError("Restart the app to change generation concurrency while work is active.", 503);
  }
  if (!current || current.concurrency !== concurrency) shared.__kaveroGenerationScheduler = new GenerationScheduler(concurrency);
  return shared.__kaveroGenerationScheduler!;
}

export async function settleGenerationBatch<T>(count: number, requestSignal: AbortSignal,
  settings: GenerationExecutionSettings, generate: (index: number, signal: AbortSignal) => Promise<T>) {
  const admission = scheduler(settings.concurrency);
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error("Generation deadline reached; active provider outcomes may be unknown.")), settings.deadlineMs);
  const signal = AbortSignal.any([requestSignal, deadline.signal]);
  try {
    return await Promise.allSettled(Array.from({ length: count }, (_, index) =>
      admission.run(() => generate(index, signal), signal)));
  } finally { clearTimeout(timer); }
}

/** Counts actual streamed bytes, regardless of a missing or misleading Content-Length. */
export async function readGenerationBody(request: Request, maxBytes: number): Promise<unknown> {
  const length = request.headers.get("content-length");
  if (length && Number(length) > maxBytes) throw new GenerationAdmissionError("Generation request exceeds the operator request-size setting.", 413);
  request.signal.throwIfAborted();
  const reader = request.body?.getReader();
  if (!reader) throw new GenerationAdmissionError("Request body must be valid JSON.", 400);
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 30_000);
  const signal = AbortSignal.any([request.signal, deadline.signal]);
  let stopped = false;
  const stop = () => { stopped = true; void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", stop, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (stopped || signal.aborted) throw new GenerationAdmissionError("Generation request was cancelled or took too long to read.", 408);
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new GenerationAdmissionError("Generation request exceeds the operator request-size setting.", 413);
      }
      chunks.push(chunk.value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; }
    catch { throw new GenerationAdmissionError("Request body must be valid JSON.", 400); }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    reader.releaseLock();
  }
}

export function validateGenerationReferenceBytes(references: Array<{ data: string }>, maxBytes: number) {
  const bytes = references.reduce((total, reference) => total + Buffer.byteLength(reference.data, "base64"), 0);
  if (bytes > maxBytes) throw new GenerationAdmissionError("Reference images exceed the operator combined image-size setting.", 413);
}
