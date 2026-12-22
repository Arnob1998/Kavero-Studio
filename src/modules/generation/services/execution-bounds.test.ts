import { afterEach, describe, expect, it, vi } from "vitest";
import { GenerationScheduler, generationExecutionSettings, readGenerationBody, settleGenerationBatch, validateGenerationReferenceBytes } from "./execution-bounds";

const signal = () => new AbortController().signal;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("generation execution admission", () => {
  it("shares FIFO admission across batches and preserves settled order/partial success", async () => {
    const scheduler = new GenerationScheduler(2);
    const work = Array.from({ length: 7 }, () => deferred<number>());
    const started: number[] = [];
    let active = 0, peak = 0;
    const tasks = work.map((entry, i) => scheduler.run(async () => {
      started.push(i); active++; peak = Math.max(active, peak);
      await entry.promise; active--;
      if (i === 1) throw new Error("provider failure");
      return i;
    }, signal()));
    const result = Promise.allSettled(tasks);
    await tick(); expect(started).toEqual([0, 1]);
    for (const entry of work) { entry.resolve(1); await tick(); }
    expect(peak).toBe(2);
    expect((await result).map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled", "fulfilled", "fulfilled", "fulfilled", "fulfilled"]);
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("removes queued aborts but holds an active slot when transport ignores abort", async () => {
    const scheduler = new GenerationScheduler(1);
    const active = deferred<number>(), control = new AbortController();
    const first = scheduler.run(() => active.promise, control.signal);
    const queued = vi.fn(async () => 2), next = vi.fn(async () => 3);
    const cancelled = scheduler.run(queued, control.signal);
    const rejected = expect(cancelled).rejects.toThrow("stop");
    const following = scheduler.run(next, signal());
    await tick(); control.abort(new Error("stop")); await rejected; await tick();
    expect(queued).not.toHaveBeenCalled(); expect(next).not.toHaveBeenCalled();
    active.resolve(1);
    expect(await first).toBe(1); expect(await following).toBe(3);
  });

  it("never starts an already cancelled request and recovers after synchronous failure", async () => {
    const scheduler = new GenerationScheduler(1), abort = new AbortController();
    abort.abort(); const task = vi.fn(async () => 1);
    await expect(scheduler.run(task, abort.signal)).rejects.toThrow();
    expect(task).not.toHaveBeenCalled();
    await expect(scheduler.run(() => { throw new Error("sync"); }, signal())).rejects.toThrow("sync");
    expect(await scheduler.run(async () => 2, signal())).toBe(2);
  });

  it("a batch deadline stops queued dispatch, signals active work and awaits its settlement", async () => {
    vi.useFakeTimers();
    const settings = { ...generationExecutionSettings(), concurrency: 1, deadlineMs: 10 };
    const active = deferred<string>(); let transportSignal!: AbortSignal;
    const generate = vi.fn((_i: number, s: AbortSignal) => { transportSignal = s; return active.promise; });
    let finished = false;
    const batch = settleGenerationBatch(3, signal(), settings, generate).then((r) => { finished = true; return r; });
    await tick(); await vi.advanceTimersByTimeAsync(11);
    expect(transportSignal.aborted).toBe(true); expect(generate).toHaveBeenCalledTimes(1); expect(finished).toBe(false);
    active.resolve("received output");
    const result = await batch;
    expect(result[0]).toEqual({ status: "fulfilled", value: "received output" });
    expect(result.slice(1).every((entry) => entry.status === "rejected")).toBe(true);
  });

  it("respects one process limit across simultaneous batch calls", async () => {
    const settings = { ...generationExecutionSettings(), concurrency: 2 };
    const gate = deferred<void>(); let active = 0, peak = 0;
    const task = async () => { active++; peak = Math.max(peak, active); await gate.promise; active--; return "image"; };
    const batches = [settleGenerationBatch(4, signal(), settings, task), settleGenerationBatch(4, signal(), settings, task)];
    await tick(); expect(active).toBe(2); gate.resolve(); await Promise.all(batches);
    expect(peak).toBe(2);
  });
});

describe("operator request safeguards", () => {
  it.each(["0", "-1", "NaN", "2.5", "65", "1e1"])("rejects invalid concurrency %s", (value) => {
    vi.stubEnv("KAVERO_GENERATION_CONCURRENCY", value);
    expect(() => generationExecutionSettings()).toThrow("KAVERO_GENERATION_CONCURRENCY");
  });
  it("uses defaults and accepts explicit operator settings", () => {
    expect(generationExecutionSettings().concurrency).toBe(2);
    vi.stubEnv("KAVERO_GENERATION_CONCURRENCY", "4");
    expect(generationExecutionSettings().concurrency).toBe(4);
  });
  it("checks aggregate decoded reference bytes, without multiplying by variant count", () => {
    expect(() => validateGenerationReferenceBytes([{ data: "AAAA" }, { data: "AAAA" }], 5)).toThrow("combined image-size");
    expect(() => validateGenerationReferenceBytes([{ data: "AAAA" }], 3)).not.toThrow();
  });
  it("rejects declared oversized requests before reading", async () => {
    const request = new Request("http://localhost", { method: "POST", body: "{}", headers: { "content-length": "100" } });
    await expect(readGenerationBody(request, 20)).rejects.toMatchObject({ status: 413 });
    expect(request.bodyUsed).toBe(false);
  });
  it("counts actual streamed bytes even with a lying content-length", async () => {
    const request = new Request("http://localhost", { method: "POST", body: JSON.stringify({ prompt: "large" }), headers: { "content-length": "1" } });
    await expect(readGenerationBody(request, 5)).rejects.toMatchObject({ status: 413 });
  });
  it("accepts valid JSON and rejects malformed JSON", async () => {
    const request = (body: string) => new Request("http://localhost", { method: "POST", body });
    await expect(readGenerationBody(request('{"prompt":"ok"}'), 100)).resolves.toEqual({ prompt: "ok" });
    await expect(readGenerationBody(request("{"), 100)).rejects.toMatchObject({ status: 400 });
  });
  it("cancels a stalled body on deadline", async () => {
    vi.useFakeTimers(); const cancel = vi.fn();
    const request = new Request("http://localhost", { method: "POST", body: new ReadableStream({ cancel }), duplex: "half" } as RequestInit);
    const read = expect(readGenerationBody(request, 100)).rejects.toMatchObject({ status: 408 });
    await vi.advanceTimersByTimeAsync(30_001); await read; expect(cancel).toHaveBeenCalledOnce();
  });
  it("cancels a stalled body when the caller disconnects", async () => {
    const controller = new AbortController(), cancel = vi.fn();
    const request = new Request("http://localhost", { method: "POST", signal: controller.signal, body: new ReadableStream({ cancel }), duplex: "half" } as RequestInit);
    const read = expect(readGenerationBody(request, 100)).rejects.toMatchObject({ status: 408 });
    controller.abort(); await read; expect(cancel).toHaveBeenCalledOnce();
  });
});
