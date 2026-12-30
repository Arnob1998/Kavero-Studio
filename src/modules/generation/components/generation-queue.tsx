"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/base/buttons/button";
import type { GenerateApiResponse, GenerateApiError, GenerationRun } from "../types";
import { readImage } from "./use-generation-history";

type Job = {
  id: string; client_key: string; label: string; finished_at: string | null; cancel_requested: boolean;
  state: "queued" | "generating" | "saving" | "completed" | "partial" | "failed" | "interrupted" | "cancelled";
};
type Pending = { owner: string; id: string; detachable: boolean; resolve: (value: boolean) => void; reject: (error: Error) => void };
const labels = { queued: "Queued", generating: "Generating", saving: "Saving", completed: "Completed",
  partial: "Needs review", failed: "Failed", interrupted: "Outcome unconfirmed", cancelled: "Cancelled" };

const endpoint = "/api/generation-jobs";
function request(owner: string, id = "", method = "GET", signal?: AbortSignal) {
  return fetch(endpoint + (id ? "?id=" + encodeURIComponent(id) : ""), {
    method, cache: "no-store", headers: { "X-Kavero-Owner": owner }, signal,
  });
}

export async function jobResult(owner: string, id: string, key: string, signal: AbortSignal) {
  const response = await request(owner, id, "GET", signal);
  const payload = await response.json() as GenerateApiResponse & GenerateApiError & {
    owner: string; clientRunId: string; prompt: string; createdAt: string; sourceGenerationId?: string; sourceImageId?: string;
  };
  if (!response.ok) return { response, payload };
  if (payload.owner !== owner || payload.clientRunId !== key || !Array.isArray(payload.images)) throw new Error("Job result unavailable.");
  const images: GenerateApiResponse["images"] = [];
  for (const image of payload.images) {
    signal.throwIfAborted();
    try { images.push(await readImage(image, owner, signal)); }
    catch { signal.throwIfAborted(); }
  }
  if (!images.length) throw new Error("Check Gallery and your storage connection to open this result.");
  if (images.length !== payload.images.length) payload.warnings.push("Some images could not be loaded.");
  payload.images = images;
  return { response, payload };
}

export function useGenerationQueue(owner: string | null) {
  const [page, setPage] = useState<{ owner: string; rows: Job[]; paused: boolean }>();
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [revision, setRevision] = useState(0);
  const [opening, setOpening] = useState(false);
  const pending = useRef<Pending | null>(null);
  const current = useRef(owner);
  current.current = owner;
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const reader = useRef<AbortController | null>(null);
  useEffect(() => {
    setPage(undefined); setError(""); setOffline(false); setOpening(false);
    if (!owner) return;
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      pending.current?.reject(new Error("Queue view closed. Check the original account for results."));
      pending.current = null;
      reader.current?.abort();
    };
  }, [owner, refresh]);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    async function load(account: string) {
      let delay = 30000;
      try {
        const response = await request(account, "", "GET", AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        const data = await response.json();
        if (controller.signal.aborted || current.current !== account) return;
        if (!response.ok || data.owner !== account || !Array.isArray(data.jobs)) throw new Error();
        const rows: Job[] = data.jobs;
        failures = 0;
        setOffline(false);
        setPage({ owner: account, rows, paused: data.workerAvailable === false });
        if (data.workerAvailable === false) delay = 10000;
        const waiting = pending.current;
        if (waiting?.owner === account) {
          const job = rows.find(row => row.id === waiting.id);
          if (!job || job.finished_at) {
            pending.current = null;
            waiting.resolve(true);
          }
        }
        if (rows.some(row => !row.finished_at)) delay = document.hidden ? 15000 : 3000;
      } catch {
        if (controller.signal.aborted) return;
        delay = 8000;
        setOffline(true);
        if (++failures >= 3 && pending.current) {
          pending.current.reject(new Error("Lost contact with the queue. Check status before submitting again."));
          pending.current = null;
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(account), delay);
      }
    }
    void load(owner);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [owner, revision]);

  async function wait(id: string, key: string, detachable: boolean) {
    if (!owner || current.current !== owner || pending.current) throw new Error("Check the original queue for results.");
    const foreground = await new Promise<boolean>((resolve, reject) => {
      pending.current = { owner, id, detachable, resolve, reject };
      refresh();
    });
    if (!foreground) return null;
    if (current.current !== owner) throw new Error("Account changed.");
    const controller = new AbortController();
    reader.current = controller;
    return jobResult(owner, id, key, controller.signal);
  }

  async function act(job: Job, open: (run: GenerationRun) => void) {
    if (!owner || current.current !== owner || opening) return;
    setError("");
    try {
      if (!job.finished_at) {
        const response = await request(owner, job.id, "DELETE");
        if (!response.ok && response.status !== 409) throw new Error("Stop request unconfirmed. Check the queue.");
        refresh();
        return;
      }
      setOpening(true);
      const controller = new AbortController();
      reader.current = controller;
      const { response, payload } = await jobResult(owner, job.id, job.client_key, controller.signal);
      if (!response.ok) throw new Error(payload.error || "Job unavailable.");
      if (current.current !== owner || controller.signal.aborted) return;
      const s = payload.settings;
      open({ ...payload, ownerId: owner, id: job.client_key, parentRunId: payload.sourceGenerationId,
        referenceImages: [], settings: { model: payload.model, aspect: s.aspectRatio, quality: s.imageSize,
          thinking: s.thinking, providerQuality: s.quality ?? "auto", count: String(s.count), background: s.background ?? "auto" } });
    } catch (cause) {
      if (current.current === owner) setError(cause instanceof Error ? cause.message : "Unable to open job.");
    } finally { if (current.current === owner) setOpening(false); }
  }

  const jobs = page?.owner === owner ? page?.rows ?? [] : [];
  const paused = page?.owner === owner && !!page?.paused;
  return { jobs, paused, error: offline ? "Queue unavailable. Check again before submitting." : error, opening, wait, act, refresh, waiting: pending.current?.owner === owner ? pending.current : null,
    detach() { if (pending.current?.detachable) { pending.current.resolve(false); pending.current = null; refresh(); } } };
}

export function GenerationQueue({ queue, busy, open }: {
  queue: ReturnType<typeof useGenerationQueue>; busy: boolean; open: (run: GenerationRun) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!queue.jobs.length && !queue.error && !queue.paused) return null;
  const active = queue.jobs.filter(job => !job.finished_at);
  const visible = expanded ? queue.jobs : active.length ? active : queue.jobs.slice(0, 1);
  return <aside aria-label="Generation queue" className="mx-auto mb-4 flex w-full max-w-3xl flex-col gap-2 rounded-3xl border border-border-button-default bg-background-primary-default p-4 text-start">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-body-medium text-text-primary">Generation queue ({active.length} active)</h2>
      {queue.jobs.length > 1 && <Button size="small" variant="secondary" onClick={() => setExpanded(!expanded)}>{expanded ? "Show less" : "Recent jobs"}</Button>}
    </div>
    {queue.paused && <p role="status" className="text-body-regular text-text-secondary">
      Generation is paused. Waiting jobs will resume when a worker returns. You can still cancel them.
    </p>}
    {visible.map(job => <div key={job.id} className="flex flex-wrap items-center gap-2 border-t border-separator-border pt-2">
      <bdi className="min-w-24 flex-1 truncate text-body-regular text-text-primary">{job.label}</bdi>
      <span role="status" className="text-caption-1-regular text-text-secondary">{job.cancel_requested && job.state === "generating" ? "Stop requested" : labels[job.state]}</span>
      {queue.waiting?.id === job.id && queue.waiting.detachable && !job.finished_at &&
        <Button size="small" variant="secondary" onClick={queue.detach}>Run in background</Button>}
      {job.state !== "cancelled" && job.state !== "saving" &&
        <Button size="small" variant="secondary" disabled={queue.opening || (job.finished_at ? busy : job.cancel_requested)}
          onClick={() => void queue.act(job, open)}>{job.finished_at ? job.state === "completed" ? "Open" : "Review" : job.state === "queued" ? "Cancel" : "Request stop"}</Button>}
    </div>)}
    {active.some(job => job.state === "generating") && <p className="text-caption-1-regular text-text-tertiary">A provider may finish and charge for work already started.</p>}
    {queue.error && <p role="alert" className="text-body-regular text-text-error-primary">{queue.error}</p>}
  </aside>;
}
