"use client";
import { useEffect, useRef, useState } from "react";
import { SaveNotice } from "./save-notice";
import type { GenerationRun } from "../types";
import type { SaveSummary } from "../persistence/save-contract";

export function GenerationSaveControls({ run, ownerId, onChange, retentionError }: {
  run: GenerationRun; ownerId: string | null; onChange: (run: GenerationRun) => void; retentionError?: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const recovery = run.saveRecovery;
  useEffect(() => { turn.current++; setBusy(false); setError(null); return () => { turn.current++; controller.current?.abort(); }; }, [recovery?.batchId, ownerId]);
  if (!recovery || recovery.ownerId !== ownerId) return null;
  const pending = recovery.outputs.filter(item => item.state !== "saved" && item.state !== "deleted");
  const saved = recovery.outputs.filter(item => item.state === "saved").length;
  const retry = async () => {
    if (busy) return;
    const requestTurn = ++turn.current;
    setBusy(true); setError(null);
    controller.current = new AbortController();
    const outputs = [...recovery.outputs];
    try {
      for (const output of pending) {
        const image = run.images.find(image => image.id === output.outputId);
        if (!image) throw new Error("The original image bytes are unavailable. No generation was repeated.");
        const response = await fetch(`/api/generation-saves/${encodeURIComponent(output.imageId)}`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataUrl: image.dataUrl }), signal: controller.current.signal,
        });
        const payload = await response.json() as { save?: SaveSummary; error?: string };
        if (requestTurn !== turn.current) return;
        if (payload.save && payload.save.imageId === output.imageId && payload.save.outputId === output.outputId
          && ["pending", "saving", "failed", "saved", "deleted"].includes(payload.save.state)) outputs.splice(outputs.findIndex(item => item.imageId === output.imageId), 1, payload.save);
        onChange({ ...run, saveRecovery: { ...recovery, outputs: [...outputs] },
          warnings: outputs.every(item => item.state === "saved" || item.state === "deleted") ? run.warnings.filter(warning => !warning.startsWith("Some images have not been saved yet.")) : run.warnings });
        if ((!response.ok || response.status === 202) && payload.save?.state !== "deleted") setError(payload.error ?? "This save is not complete. Try again shortly.");
      }
    } catch (error) { if (requestTurn === turn.current) setError(error instanceof Error ? error.message : "Saving could not be confirmed."); }
    finally { if (requestTurn === turn.current) setBusy(false); }
  };
  if (!pending.length) {
    return <SaveNotice key={recovery.batchId + "-complete"} title={saved ? "Saved to Gallery" : "Removed from Gallery"} />;
  }
  return (
    <SaveNotice
      key={recovery.batchId + "-pending"}
      title={`${saved} of ${saved + pending.length} saved to Gallery`}
      detail={error || retentionError || "Retry saving without generating again. You can still download your images."}
      retry={() => void retry()}
      busy={busy}
    />
  );
}
