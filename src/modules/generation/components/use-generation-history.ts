"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GenerationRun, GeneratedImage, ReferenceImage } from "../types";
import { galleryUrl, mergeHistory } from "../persistence/history";
import { visibleTo } from "../persistence/recovery";
import { historyReferences } from "../persistence/history-references";
import { isSupportedImageMimeType, readFileAsDataUrl } from "../utils/client-helpers";

type Cursor = { id: string; time: string };
type Page = { owner: string; runs: GenerationRun[]; next: Cursor | null };

export async function readImage(image: GeneratedImage, owner: string, signal: AbortSignal) {
  if (!image.galleryId) return image;
  const response = await fetch(galleryUrl(image.galleryId), {
    headers: { "x-kavero-generation-owner": owner }, cache: "no-store", signal,
  });
  if (!response.ok) throw new Error("Image unavailable");
  const blob = await response.blob();
  if (!blob.size || !isSupportedImageMimeType(blob.type)) throw new Error("Invalid saved image");
  return { ...image, mimeType: blob.type, dataUrl: await readFileAsDataUrl(blob) };
}

export async function openHistoryRun(run: GenerationRun, rows: GenerationRun[], owner: string, signal: AbortSignal) {
  if (run.ownerId !== owner || !run.historyId) throw new Error("Account changed.");
  const images: GeneratedImage[] = [];
  const warnings: string[] = [];
  for (const image of run.images) {
    signal.throwIfAborted();
    try { images.push(await readImage(image, owner, signal)); }
    catch { signal.throwIfAborted(); }
  }
  if (!images.length) throw new Error("This result is unavailable. Check Gallery and your storage connection.");
  if (images.length !== run.images.length) warnings.push("Some saved images could not be loaded.");
  let referenceImages: ReferenceImage[] = [];
  if (run.sourceImageId && run.parentRunId) {
    const matches = (item: GenerationRun) => item.ownerId === owner &&
      (item.id === run.parentRunId || item.historyId === run.parentRunId);
    let parent = rows.find(matches);
    if (!parent) {
      try {
        const response = await fetch("/api/generation-history?parent=" + encodeURIComponent(run.parentRunId), {
          cache: "no-store", headers: { "X-Kavero-Owner": owner }, signal,
        });
        if (response.ok) {
          const page: Page = await response.json();
          if (page.owner === owner) parent = page.runs.find(matches);
        }
      } catch { signal.throwIfAborted(); }
    }
    const source = parent?.images.find(item => item.id === run.sourceImageId);
    if (source) {
      const original = await readImage(source, owner, signal).catch(() => null);
      if (original && isSupportedImageMimeType(original.mimeType)) {
        referenceImages = [{ ...original, mimeType: original.mimeType, name: "Original variation " + original.variant,
          size: Math.floor(original.dataUrl.split(",")[1].length * 0.75) }];
      }
    }
  } else if (run.referenceNames?.length) {
    referenceImages = await historyReferences(owner, run.historyId).catch(() => []);
  }
  if ((run.referenceNames?.length || run.sourceImageId) && !referenceImages.length) {
    warnings.push(run.referenceNames?.length ? "References unavailable on this device: " + run.referenceNames.join(", ") : "Original image unavailable.");
  }
  signal.throwIfAborted();
  return { ...run, images, referenceImages, previewOnly: false, warnings };
}

export function useGenerationHistory(owner: string | null, live: GenerationRun[], active: GenerationRun | null, lastJob?: string) {
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const [listError, setListError] = useState(false);
  const [openError, setOpenError] = useState("");
  const listing = useRef<AbortController | null>(null);
  const selection = useRef<AbortController | null>(null);
  const current = useRef(owner);
  current.current = owner;
  const saved = owner && page?.owner === owner ? page : null;
  const runs = mergeHistory(live, saved?.runs ?? []);

  const load = useCallback(async (cursor?: Cursor | null) => {
    if (!owner) return;
    listing.current?.abort();
    const controller = new AbortController();
    listing.current = controller;
    setLoading(true);
    setListError(false);
    try {
      const response = await fetch("/api/generation-history" + (cursor ? "?" + new URLSearchParams(cursor) : ""), {
        cache: "no-store", headers: { "X-Kavero-Owner": owner }, signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const result: Page = await response.json();
      if (result.owner !== owner || !Array.isArray(result.runs)) throw new Error();
      if (current.current === owner && !controller.signal.aborted) {
        setPage(previous => {
          if (previous?.owner !== owner) return result;
          if (cursor) return { ...result, runs: [...previous.runs, ...result.runs] };
          if (!result.next || previous.runs.length <= result.runs.length) return result;
          const boundary = previous.runs.findIndex(run => run.historyId === result.next?.id);
          if (boundary < 0) return result;
          return { ...previous, runs: [...result.runs, ...previous.runs.slice(boundary + 1)] };
        });
      }
    } catch {
      if (!controller.signal.aborted && current.current === owner) setListError(true);
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }, [owner]);

  const latest = live[0]?.saveRecovery;
  const savedBatch = latest?.outputs.some(item => item.state === "saved") ? latest.batchId : null;
  const lastSavedLocal = active?.historyId ? null : active?.images[0]?.savedImageId;
  useEffect(() => {
    if (lastSavedLocal || savedBatch || lastJob) void load();
  }, [lastSavedLocal, savedBatch, lastJob, load]);

  const cancel = useCallback(() => {
    selection.current?.abort();
    setOpening(false);
    setOpenError("");
  }, []);
  useEffect(() => {
    setPage(null);
    setLoading(false);
    setListError(false);
    cancel();
    void load();
    return () => { listing.current?.abort(); selection.current?.abort(); };
  }, [load, cancel]);

  useEffect(() => {
    const batch = active?.saveRecovery;
    if (!owner || batch?.ownerId !== owner || !active?.referenceImages.length || active.sourceImageId ||
      !batch.outputs.some(item => item.state === "saved")) return;
    void historyReferences(owner, batch.batchId, active.referenceImages).catch(() => {});
  }, [active, owner]);

  async function open(run: GenerationRun, show: (result: GenerationRun) => void) {
    cancel();
    if (!owner || !visibleTo(run, owner)) return;
    if (!run.previewOnly) { show(run); return; }
    const controller = new AbortController();
    selection.current = controller;
    setOpening(true);
    try {
      const result = await openHistoryRun(run, runs, owner, controller.signal);
      if (!controller.signal.aborted && current.current === owner) show(result);
    } catch (error) {
      if (!controller.signal.aborted && current.current === owner) {
        setOpenError(error instanceof Error ? error.message : "Unable to open this result.");
      }
    } finally { if (!controller.signal.aborted) setOpening(false); }
  }

  return { runs, loading, opening, listError, openError, open, cancel, more: !!saved?.next,
    loadMore: () => void load(saved?.next) };
}
