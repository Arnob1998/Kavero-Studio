"use client";

import { useState } from "react";
import { RiArtboardLine, RiDownloadLine } from "@remixicon/react";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { imageDownloadName } from "@/lib/image-export";
import { uploadCanvasAsset } from "@/modules/assets/canvas-assets";
import { createDesign } from "@/modules/canvas/persistence/designs-repository";
import { isLibraryOwner } from "@/modules/shared/library-query-cache";
import { galleryUrl, savedImageId } from "../persistence/history";
import type { GeneratedImage, GenerationRun } from "../types";

export async function createResultDesign(image: GeneratedImage, owner: string, galleryId?: string) {
  const checkOwner = () => {
    if (!isLibraryOwner(owner)) throw new Error("Check your account before opening this image in Canvas.");
  };
  checkOwner();
  const response = await fetch(image.dataUrl);
  if (!response.ok) throw new Error("Unable to read the generated image.");
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  bitmap.close();
  const name = "Variation " + image.variant;
  checkOwner();
  const source = galleryId ? galleryUrl(galleryId) : (await uploadCanvasAsset(
    new File([blob], imageDownloadName(name, image.mimeType), { type: image.mimeType }), undefined, owner,
  )).public_url;
  checkOwner();
  const scale = Math.min(1, 8000 / Math.max(width, height));
  const pageWidth = Math.max(100, Math.round(width * scale));
  const pageHeight = Math.max(100, Math.round(height * scale));
  const layer = {
    type: "Image", src: source, kaveroAssetSrc: source, crossOrigin: "anonymous",
    width, height, left: pageWidth / 2, top: pageHeight / 2, originX: "center", originY: "center",
    scaleX: scale, scaleY: scale, strokeWidth: 0,
  };
  const design = await createDesign({
    name, width: pageWidth, height: pageHeight, canvas_json: JSON.stringify({ objects: [layer] }),
  }, owner);
  checkOwner();
  return "/design/" + encodeURIComponent(design.id);
}

export function CanvasAction({ image, owner, galleryId, compact = false }: {
  image: GeneratedImage; owner?: string | null; galleryId?: string; compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  async function openCanvas() {
    if (!owner || busy) return;
    const tab = window.open("about:blank", "_blank");
    if (tab) {
      tab.opener = null;
      tab.document.title = "Preparing Canvas";
      tab.document.body.textContent = "Preparing your image in Canvas…";
    }
    try {
      setBusy(true);
      setError("");
      if (url && !isLibraryOwner(owner)) throw new Error("Check your account before opening this image in Canvas.");
      const target = url || await createResultDesign(image, owner, galleryId);
      setUrl(target);
      if (tab && !tab.closed) tab.location.replace(target);
      else setError("Your design is ready. Open it using the link below.");
    } catch (cause) {
      tab?.close();
      setError(cause instanceof Error ? cause.message : "Could not open Canvas.");
    } finally {
      setBusy(false);
    }
  }

  const label = busy ? "Preparing Canvas…" : "Open in Canvas";
  return <>
    {compact ? (
      <Button variant="secondary" size="small" iconOnly leadingIcon={RiArtboardLine}
        className="rounded-lg border-transparent bg-transparent shadow-none"
        aria-label={label + " · " + image.variant} title={owner ? label : "Sign in to open this image in Canvas"}
        disabled={busy || !owner} onClick={openCanvas} />
    ) : (
      <Button leadingIcon={RiArtboardLine} disabled={busy || !owner} onClick={openCanvas}>{label}</Button>
    )}
    {!compact && !owner && <p className="text-caption-1-regular text-text-secondary">Sign in to open this image in Canvas.</p>}
    {error && <p role="alert" className={compact
      ? "absolute bottom-full mb-2 w-48 rounded-xl bg-background-primary-default p-2 text-caption-1-regular text-text-primary shadow-lg"
      : "text-caption-1-regular text-text-secondary"}>
      {error}
      {url && <a className="block underline" href={url} target="_blank" rel="noopener">View design</a>}
    </p>}
  </>;
}

export function ResultDetails({ run, image, owner }: {
  run: GenerationRun; image: GeneratedImage; owner?: string | null;
}) {
  return <aside aria-label="Image details" className="flex flex-col gap-3 rounded-3xl border border-border-button-default bg-background-primary-default/80 p-4 text-start backdrop-blur-xl">
    <h2 className="text-headline-medium text-text-primary">Image details</h2>
    <dl className="grid gap-2 text-body-regular">
      {[["Model", run.modelLabel], ["Ratio", run.settings.aspect], ["Size", run.settings.quality],
        ["Format", image.mimeType.split("/")[1]?.toUpperCase()]].map(([label, value]) =>
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-text-secondary">{label}</dt>
          <dd className="text-end text-text-primary">{value}</dd>
        </div>)}
    </dl>
    <p className="line-clamp-3 border-t border-separator-border pt-3 text-body-regular text-text-secondary" title={run.prompt}>{run.prompt}</p>
    <CanvasAction image={image} owner={owner} galleryId={savedImageId(run, image)} />
    <ButtonLink variant="secondary" leadingIcon={RiDownloadLine} href={image.dataUrl}
      download={imageDownloadName("kavero-" + image.variant, image.mimeType)}>Download</ButtonLink>
  </aside>;
}
