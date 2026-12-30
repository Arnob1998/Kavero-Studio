"use client";
import { useEffect, useRef, useState } from "react";
import { saveActions, settled, visibleTo } from "../persistence/recovery";
import { SaveNotice } from "./save-notice";
import type { GenerationRun } from "../types";
import { readSaveReceipt } from "../persistence/save-contract";

export function GenerationSaveControls({ run, ownerId, onChange, retentionError }: {
  run: GenerationRun; ownerId: string | null; onChange: (run: GenerationRun) => void; retentionError?: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uncertain = useRef(new Set<string>());
  const turn = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const recovery = run.saveRecovery;
  useEffect(() => { uncertain.current.clear(); turn.current++; setBusy(false); setError(null); return () => { turn.current++; controller.current?.abort(); }; }, [recovery?.batchId, ownerId]);
  if (!recovery || !visibleTo(run, ownerId)) return null;
  const { retry: pending, saved, unconfirmed } = saveActions(run, recovery);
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
        const url = `/api/generation-saves/${encodeURIComponent(output.imageId)}`;
        if (run.restoredDraft || uncertain.current.has(output.imageId)) {
          const status = await fetch(url, { method: "GET", cache: "no-store", signal: controller.current.signal });
          const { save } = await status.json();
          if (requestTurn !== turn.current) return;
          if (status.status !== 200 || save?.state !== "failed" ||
              save.imageId !== output.imageId || save.outputId !== output.outputId) {
            const receipt = readSaveReceipt(save, status.status, output);
            if (!receipt || !settled([receipt])) throw new Error("Saving could not be confirmed.");
            outputs[outputs.indexOf(output)] = receipt;
            onChange({ ...run, saveRecovery: { ...recovery, outputs: [...outputs] } });
            continue;
          }
        }
        uncertain.current.add(output.imageId);
        const response = await fetch(url, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataUrl: image.dataUrl }), signal: controller.current.signal,
        });
        const payload: unknown = await response.json();
        if (requestTurn !== turn.current) return;
        const body = payload && typeof payload === "object" ? payload : {};
        const message = "error" in body && typeof body.error === "string" ? body.error : undefined;
        const receipt = readSaveReceipt("save" in body ? body.save : null, response.status, output);
        if (!receipt) {
          setError(message || "Saving could not be confirmed.");
          continue;
        }
        uncertain.current.delete(output.imageId);
        outputs[outputs.indexOf(output)] = receipt;
        onChange({ ...run, saveRecovery: { ...recovery, outputs: [...outputs] },
          warnings: !unconfirmed && settled(outputs) ? run.warnings.filter(warning => !warning.startsWith("Some images have not been saved yet.")) : run.warnings });
        if (receipt.state !== "saved" && receipt.state !== "deleted") {
          setError(message || "This save is not complete. Try again shortly.");
        }
      }
    } catch (error) { if (requestTurn === turn.current) setError(error instanceof Error ? error.message : "Saving could not be confirmed."); }
    finally { if (requestTurn === turn.current) setBusy(false); }
  };
  if (unconfirmed && !pending.length) {
    return <SaveNotice key={recovery.batchId + "-unknown"} unconfirmed title="Save unconfirmed"
      detail={retentionError || "Check status in generation recovery. Download your originals before leaving."} />;
  }
  if (!pending.length) {
    return <SaveNotice key={recovery.batchId + "-complete"} title={saved ? "Saved to Gallery" : "Removed from Gallery"} />;
  }
  return (
    <SaveNotice
      key={recovery.batchId + "-pending"}
      title={unconfirmed ? "Some saves are unconfirmed" : `${saved} of ${saved + pending.length} saved to Gallery`}
      detail={error || retentionError || "Retry saving without generating again. You can still download your images."}
      retry={() => void retry()}
      busy={busy}
    />
  );
}
