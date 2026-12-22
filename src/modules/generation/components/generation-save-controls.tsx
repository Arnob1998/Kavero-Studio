"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, RotateCcw } from "lucide-react";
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
  return <section aria-label="Save generated images" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#121212] px-4 py-3 text-left">
    <div className="min-w-0 flex-1"><p className="flex items-center gap-2 text-sm font-semibold text-white/90">{pending.length ? `${saved} of ${outputsCount(recovery.outputs)} saved to Gallery` : saved ? <><Check size={15} className="text-emerald-300"/>Saved to Gallery</> : "Removed from Gallery"}</p>
      {pending.length > 0 && <p className="mt-1 text-xs text-white/55">Retry saving these images without generating again. Downloads remain available.</p>}
      {(error || (pending.length > 0 && retentionError)) && <p role="status" className="mt-1 text-xs text-amber-200">{error || retentionError}</p>}
    </div>
    {pending.length > 0 && <button type="button" disabled={busy} onClick={() => void retry()} className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-50">{busy ? <Loader2 size={14} className="animate-spin"/> : <RotateCcw size={14}/>} {busy ? "Saving…" : "Retry save"}</button>}
  </section>;
}
function outputsCount(outputs: SaveSummary[]) { return outputs.length; }
