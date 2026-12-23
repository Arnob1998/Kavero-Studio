"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2, PanelLeftOpen, Plus, Send, X } from "lucide-react";
import { RiDownloadLine, RiLayoutGridLine, RiSparklingLine } from "@remixicon/react";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { savedImageId } from "../persistence/history";
import { CanvasAction, ResultDetails } from "./result-details";
import { cx } from "@/utils/cx";
import { brand } from "@/lib/brand";
import { imageDownloadName } from "@/lib/image-export";
import { DownloadImagesButton } from "./download-images-button";
import { getBrowserImageModelByAlias, getBrowserImageModelByLegacyId } from "@/modules/model-providers/image-browser";
import type { GeneratedImage, GenerationRun, ReferenceImage } from "../types";
import { formatBytes } from "../utils/client-helpers";

function SourceContent({ prompt, images }: { prompt: string; images: ReferenceImage[] }) {
  return (
    <div className="h-full min-h-0 overflow-y-auto p-4 pt-5 [scrollbar-color:rgb(255_255_255_/_0.24)_transparent]">
      <div className="rounded-xl border border-white/[0.08] bg-black/30 p-4 text-left">
        <span className="text-[10px] font-black uppercase tracking-[0.08em] text-white/38">Prompt</span>
        <p className="mt-2 whitespace-pre-wrap text-[13px] font-semibold leading-6 text-white/74">
          {prompt || "Prompt will appear here."}
        </p>
      </div>

      {images.length > 0 ? (
        <div className="mt-4">
          <span className="text-[10px] font-black uppercase tracking-[0.08em] text-white/38">
            References · {images.length}
          </span>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {images.map((image, index) => (
              <div
                key={`${image.name}-${image.size}-${index}`}
                className="grid min-h-[132px] place-items-center overflow-hidden rounded-lg border border-white/[0.08] bg-black/28 p-1"
                title={`${image.name} (${formatBytes(image.size)})`}
              >
                {image.mimeType === "image/heic" || image.mimeType === "image/heif" ? (
                  <span className="px-3 text-center text-[11px] font-bold text-white/62">{image.name}</span>
                ) : (
                  <img className="max-h-[220px] w-full object-contain" src={image.dataUrl} alt={image.name} />
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ResultCollage({
  run, images, focusedImage, onFocus, onClearFocus, editing, compact, owner, onVariation,
}: {
  run: GenerationRun;
  images: GeneratedImage[];
  focusedImage: GeneratedImage | null;
  onFocus: (image: GeneratedImage) => void;
  onClearFocus: () => void;
  editing: boolean;
  compact?: boolean;
  owner?: string | null;
  onVariation?: (image: GeneratedImage) => void;
}) {
  const fade = useScrollFade();
  if (focusedImage) {
    return (
      <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-3 px-3 pt-14 pb-32">
        <div className="flex min-h-0 min-w-0 items-center justify-center">
          <img
            className="block max-h-full max-w-full rounded-xl shadow-2xl ring-2 ring-accent-500 ring-offset-2 ring-offset-background-full motion-safe:animate-in motion-safe:fade-in"
            key={focusedImage.id}
            src={focusedImage.dataUrl}
            alt={`Generated variation ${focusedImage.variant}`}
          />
        </div>
        <div className="mx-auto flex max-w-full items-center gap-2 rounded-2xl border border-border-button-default bg-background-primary-default/80 p-1.5 shadow-lg backdrop-blur-xl">
          <Button size="small" variant="secondary" leadingIcon={RiLayoutGridLine} aria-label="Collage"
            disabled={editing} title="Back to results" onClick={onClearFocus} className="border-transparent bg-transparent shadow-none">
            <span className="hidden sm:inline">Results</span>
          </Button>
          {images.length > 1 && (
            <div className="flex min-w-0 gap-1.5 overflow-x-auto px-1 py-1">
              {images.map(image => (
                <Button key={image.id} variant="secondary" size="small"
                  className={cx("size-9 shrink-0 overflow-hidden rounded-lg border-0 p-0 shadow-none [&>span]:px-0",
                    image.id === focusedImage.id ? "ring-2 ring-accent-500" : "opacity-60 hover:opacity-100")}
                  disabled={editing}
                  aria-label={`Focus variation ${image.variant}`} aria-pressed={image.id === focusedImage.id}
                  onClick={() => onFocus(image)}>
                  <img className="size-9 object-cover" src={image.dataUrl} alt="" />
                </Button>
              ))}
            </div>
          )}
          <ButtonLink variant="secondary" iconOnly size="small" leadingIcon={RiDownloadLine}
            className="border-transparent bg-transparent shadow-none"
            href={focusedImage.dataUrl} download={imageDownloadName(`${brand.slug}-${focusedImage.variant}`, focusedImage.mimeType)}
            aria-label="Download focused image" title="Download" />
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full pt-12">
      <div className="relative h-full">
        <div onScroll={fade.onScroll} className="h-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden sm:snap-none sm:overflow-x-hidden sm:overflow-y-auto">
          <div className="flex min-h-full w-max min-w-full content-center items-center justify-center gap-4 p-3 sm:w-full sm:flex-wrap sm:gap-6">
            {images.map(image => (
              <div key={image.id} className={cx("group relative flex min-w-32 max-w-[min(72vw,100%)] justify-center shrink-0 snap-center sm:max-w-full sm:shrink",
                images.length === 2 && "sm:max-w-[calc(50%-0.75rem)]",
                images.length >= 3 && "sm:max-w-[calc(33.333%-1rem)]",
                images.length > 6 && "xl:max-w-[calc(25%-1.125rem)]")}>
                <Button variant="secondary" onClick={() => onFocus(image)}
                  aria-label={`Focus generated image ${image.variant}`}
                  className="block h-auto max-w-full cursor-zoom-in rounded-xl border-0 bg-transparent p-0 shadow-2xl transition-shadow hover:bg-transparent hover:ring-1 hover:ring-accent-400 focus-visible:ring-2 focus-visible:ring-border-focus-ring [&>span]:block [&>span]:px-0">
                  <img
                    className={cx("block h-auto max-w-full rounded-xl",
                      compact ? "max-h-[clamp(15rem,100svh-36rem,47rem)] min-[920px]:max-h-[clamp(15rem,100svh-31rem,47rem)]" : "max-h-[min(62svh,720px)]")}
                    src={image.dataUrl} alt={`Generated variation ${image.variant}`} />
                </Button>
                <div role="group" aria-label={`Actions for image ${image.variant}`}
                  className="absolute start-1/2 bottom-2 -translate-x-1/2 rtl:translate-x-1/2 flex w-fit items-center justify-center gap-0.5 rounded-xl border border-border-button-default bg-background-primary-default/85 p-1 shadow-lg backdrop-blur-xl transition duration-150 pointer-fine:pointer-events-none pointer-fine:translate-y-1 pointer-fine:opacity-0 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 has-[[role=alert]]:opacity-100 has-[[role=alert]]:pointer-events-auto">
                  {onVariation && <Button variant="secondary" iconOnly size="small" leadingIcon={RiSparklingLine}
                    className="border-transparent bg-transparent shadow-none" onClick={() => onVariation(image)}
                    aria-label={`Create variation of image ${image.variant}`} title="Create variation" />}
                  <CanvasAction key={owner} compact image={image} owner={owner} galleryId={savedImageId(run, image)} />
                  <ButtonLink variant="secondary" size="small" iconOnly leadingIcon={RiDownloadLine}
                    className="border-transparent bg-transparent shadow-none"
                    href={image.dataUrl} download={imageDownloadName(`${brand.slug}-${image.variant}`, image.mimeType)}
                    aria-label={`Download generated image ${image.variant}`} title="Download" />
                </div>
              </div>
            ))}
          </div>
        </div>
        <ScrollFade progress={fade.progress} surfaceClassName="from-background-full" />
      </div>
    </div>
  );
}
export function GenerationResultsWorkspace({
  run,
  isGenerating,
  loadingPhrase,
  error,
  errorAction,
  actionsSlot,
  sourcePrompt,
  canStartNew = true,
  allowVariations = true,
  onStartNewPrompt,
  onEditImage,
  iterationRuns = [],
  onSelectRun,
  canvasOwner,
  onInspect,
  withComposer,
  requestedFocusedImageId = null,
}: {
  run: GenerationRun | null;
  isGenerating: boolean;
  loadingPhrase: string;
  error: string | null;
  errorAction?: ReactNode;
  actionsSlot?: ReactNode;
  sourcePrompt?: string;
  canStartNew?: boolean;
  allowVariations?: boolean;
  onStartNewPrompt: () => void;
  onEditImage: (image: GeneratedImage, prompt: string) => Promise<void>;
  iterationRuns?: GenerationRun[];
  onSelectRun?: (run: GenerationRun) => void;
  onInspect?: (inspecting: boolean) => void;
  withComposer?: boolean;
  canvasOwner?: string | null;
  requestedFocusedImageId?: string | null;
}) {
  const [focusedImageId, setFocusedImageId] = useState<string | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [editPrompt, setEditPrompt] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const editField = useRef<HTMLTextAreaElement>(null);
  const sourceButtonRef = useRef<HTMLButtonElement>(null);
  const focusedImage = run?.images.find((image) => image.id === focusedImageId) ?? null;
  const warnings = run?.warnings.filter(warning =>
    !run.saveRecovery?.outputs.length || !warning.startsWith("Some images have not been saved yet."));
  const inspecting = Boolean(focusedImage || sourceOpen);
  useEffect(() => {
    onInspect?.(inspecting);
    return () => onInspect?.(false);
  }, [inspecting, onInspect]);

  const runModel = run
    ? getBrowserImageModelByAlias(run.model) ?? getBrowserImageModelByLegacyId(run.settings.model)
    : null;
  const editable = allowVariations && runModel?.provider === "gemini" && runModel.supportsReferenceEditing;
  const canEditFocusedImage = focusedImage && editable;
  const owner = canvasOwner && (!run?.ownerId || run.ownerId === canvasOwner)
    && (!run?.saveRecovery || run.saveRecovery.ownerId === canvasOwner) ? canvasOwner : null;

  useEffect(() => {
    if (!focusedImage || sourceOpen || isEditing) return;
    function leaveSelection(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) setFocusedImageId(null);
    }
    window.addEventListener("keydown", leaveSelection);
    return () => window.removeEventListener("keydown", leaveSelection);
  }, [focusedImage, sourceOpen, isEditing]);

  useEffect(() => {
    setFocusedImageId(
      requestedFocusedImageId && run?.images.some((image) => image.id === requestedFocusedImageId)
        ? requestedFocusedImageId
        : null,
    );
    setSourceOpen(false);
    setEditPrompt("");
    setEditError(null);
  }, [requestedFocusedImageId, run?.id, run?.images]);

  const submitEdit = async () => {
    const prompt = editPrompt.trim();
    if (!focusedImage || !canEditFocusedImage || !prompt || isEditing) return;
    setIsEditing(true);
    setEditError(null);
    try {
      await onEditImage(focusedImage, prompt);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Image editing failed.");
    } finally {
      setIsEditing(false);
    }
  };

  useEffect(() => {
    if (!sourceOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSourceOpen(false);
      window.requestAnimationFrame(() => sourceButtonRef.current?.focus());
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [sourceOpen]);

  return (
    <div className={cx("mx-auto w-full", withComposer && !inspecting ? "max-w-[1040px]" : "max-w-[1680px]")}>
      <div className={cx("grid min-w-0 items-start gap-3", focusedImage && "lg:grid-cols-[minmax(0,1fr)_17rem]")}>
      <div className={cx("relative min-w-0",
        withComposer && !inspecting ? "h-[clamp(20rem,100svh-31rem,52rem)] min-[920px]:h-[clamp(20rem,100svh-26rem,52rem)]" : "h-[min(76svh,880px)] min-h-[460px]")}>
        <div className="absolute inset-x-0 top-0 z-30 mx-auto flex w-fit items-center gap-1 rounded-2xl border border-border-button-default bg-background-primary-default/70 p-1 shadow-md backdrop-blur-2xl">
          {!isGenerating && run && run.images.length > 1 ? (
            <DownloadImagesButton images={run.images.map((image) => ({ ...image, name: `${brand.slug}-${image.variant}` }))} name={`${brand.slug}-images`} />
          ) : null}
          <button
            aria-label="Source"
            ref={sourceButtonRef}
            className="inline-flex h-8 items-center gap-2 rounded-md px-2 text-[10px] font-black uppercase tracking-[0.06em] text-white/62 transition hover:bg-white/[0.08] hover:text-white"
            type="button"
            aria-expanded={sourceOpen}
            aria-controls="generation-source-panel"
            onClick={() => setSourceOpen(true)}
          >
            <PanelLeftOpen size={15} />
            <span className="hidden sm:inline">Source</span>
          </button>
          <button
            className="inline-flex h-8 items-center gap-2 rounded-md px-2 text-[10px] font-black uppercase tracking-[0.06em] text-white/62 transition hover:bg-white/[0.08] hover:text-white"
            type="button"
            aria-label="New prompt"
            disabled={isGenerating || isEditing || !canStartNew}
            onClick={onStartNewPrompt}
          >
            <Plus size={15} />
            <span className="hidden sm:inline">New prompt</span>
          </button>
        </div>

        {isGenerating ? (
          <div className="grid h-full place-items-center bg-black/72 text-center">
            <span>
              <span className="mx-auto block h-10 w-10 animate-spin rounded-full border-2 border-white/16 border-t-accent" />
              <span className="mt-3 block text-[13px] font-extrabold text-white">{loadingPhrase}</span>
            </span>
          </div>
        ) : error ? (
          <div className="grid h-full place-items-center p-8 text-center">
            <div><p className="max-w-[56ch] rounded-xl border border-red-400/20 bg-red-500/10 p-4 text-[13px] font-semibold leading-5 text-red-100">{error}</p>{errorAction}</div>
          </div>
        ) : run?.images.length ? (
          <ResultCollage
            key={run.id}
            run={run}
            editing={isEditing}
            images={run.images}
            focusedImage={focusedImage}
            onFocus={(image) => {
              if (isEditing || image.id === focusedImageId) return;
              setEditError(null);
              setEditPrompt("");
              setFocusedImageId(image.id);
            }}
            onClearFocus={() => { if (!isEditing) setFocusedImageId(null); }}
            owner={owner}
            onVariation={editable ? image => {
              setFocusedImageId(image.id);
              window.requestAnimationFrame(() => editField.current?.focus());
            } : undefined}
            compact={withComposer}
          />
        ) : (
          <div className="grid h-full place-items-center text-[13px] font-semibold text-white/46">Waiting for output</div>
        )}

        {focusedImage ? (
          <div className="absolute inset-x-3 bottom-3 z-30 mx-auto w-[min(760px,calc(100%-24px))]">
            {canEditFocusedImage ? (
              <form
                className="rounded-2xl border border-white/[0.1] bg-black/76 p-2 shadow-[0_20px_70px_rgb(0_0_0_/_0.62)] backdrop-blur-2xl"
                aria-label="Edit focused image"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitEdit();
                }}
              >
                <div className="flex items-end gap-2">
                  <label className="min-w-0 flex-1 text-left">
                    <span className="sr-only">Describe the image edit</span>
                    <textarea
                      ref={editField}
                      className="block max-h-28 min-h-12 w-full resize-none bg-transparent px-3 py-2 text-[13px] font-semibold leading-5 text-white outline-none placeholder:text-white/42"
                      value={editPrompt}
                      placeholder="Describe what to change..."
                      disabled={isEditing}
                      onChange={(event) => setEditPrompt(event.target.value)}
                    />
                  </label>
                  <button
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
                    type="submit"
                    aria-label={isEditing ? "Editing image" : "Edit image"}
                    disabled={isEditing || !editPrompt.trim()}
                  >
                    {isEditing ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}
                  </button>
                </div>
                {editError ? <p className="px-3 pb-1 text-left text-[11px] font-semibold text-red-200">{editError}</p> : null}
              </form>
            ) : (
              <p className="rounded-xl border border-white/[0.08] bg-black/68 px-3 py-2 text-center text-[11px] font-semibold text-white/52 backdrop-blur-xl">
                Iterative editing is not available for {runModel?.displayLabel ?? "this model"}.
              </p>
            )}
            {iterationRuns.length > 1 ? (
              <div className="mt-2 flex justify-center gap-1.5 overflow-x-auto">
                {iterationRuns.map((iteration, index) => (
                  <button
                    key={iteration.id}
                    className={`h-7 shrink-0 rounded-lg border px-2 text-[10px] font-bold transition ${iteration.id === run?.id ? "border-accent/60 bg-accent/18 text-white" : "border-white/[0.08] bg-black/54 text-white/52 hover:text-white"}`}
                    type="button"
                    aria-label={`Open iteration ${index + 1}`}
                    aria-current={iteration.id === run?.id ? "step" : undefined}
                    disabled={isEditing}
                    onClick={() => onSelectRun?.(iteration)}
                  >
                    {index === 0 ? "Original" : `Edit ${index}`}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {sourceOpen ? (
          <>
            <button
              className="absolute inset-0 z-40 bg-black/56 backdrop-blur-[2px]"
              type="button"
              aria-label="Close source panel"
              onClick={() => setSourceOpen(false)}
            />
            <aside
              id="generation-source-panel"
              className="absolute inset-y-0 left-0 z-50 flex w-[min(92%,560px)] flex-col border-r border-white/[0.1] bg-[#101010]/96 shadow-[28px_0_90px_rgb(0_0_0_/_0.68)] backdrop-blur-2xl"
              aria-label="Source prompt and references"
            >
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
                <span>
                  <span className="block text-[11px] font-black uppercase tracking-[0.08em] text-white/72">Source</span>
                  <span className="block text-[10px] font-semibold text-white/40">Prompt and reference images</span>
                </span>
                <button
                  className="grid h-9 w-9 place-items-center rounded-lg text-white/62 transition hover:bg-white/[0.08] hover:text-white"
                  type="button"
                  aria-label="Close source panel"
                  autoFocus
                  onClick={() => {
                    setSourceOpen(false);
                    window.requestAnimationFrame(() => sourceButtonRef.current?.focus());
                  }}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="min-h-0 flex-1">
                <SourceContent prompt={run?.prompt ?? sourcePrompt ?? ""} images={run?.referenceImages ?? []} />
              </div>
            </aside>
          </>
        ) : null}
      </div>

      {focusedImage && run && !isGenerating && !error && (
        <ResultDetails key={JSON.stringify([run.id, focusedImage.id, owner])} image={focusedImage} run={run}
          owner={owner} />
      )}
      </div>
      {actionsSlot}
      {warnings?.length ? (
        <p className="mt-3 text-left text-[11px] font-semibold leading-5 text-yellow-100/72">{warnings.join(" ")}</p>
      ) : null}
    </div>
  );
}
