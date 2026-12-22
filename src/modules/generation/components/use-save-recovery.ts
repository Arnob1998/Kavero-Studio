"use client";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { GenerationRun } from "../types";
import { keepPendingOutput, loadPendingOutputs } from "../persistence/pending-output-store";

export function useSaveRecovery(enabled: boolean, run: GenerationRun | null, onRun: (run: GenerationRun | null) => void) {
  const [owner, setOwner] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<GenerationRun[]>([]);
  const [retentionError, setRetentionError] = useState<string | null>(null);
  const ownerRef = useRef(owner); ownerRef.current = owner;
  const runRef = useRef(run); runRef.current = run;
  const onRunRef = useRef(onRun); onRunRef.current = onRun;
  useEffect(() => {
    if (!enabled) { setOwner(null); setDrafts([]); return; }
    let stopped = false, epoch = 0;
    const refresh = async () => {
      const turn = ++epoch;
      try {
        const response = await fetch("/api/generation-saves", { cache: "no-store" });
        if (!response.ok) throw new Error();
        const payload = await response.json();
        if (stopped || turn !== epoch) return;
        const next = typeof payload.ownerId === "string" ? payload.ownerId : null;
        ownerRef.current = next; setOwner(next); setDrafts([]);
        if ((runRef.current?.ownerId && runRef.current.ownerId !== next) || (runRef.current?.saveRecovery && runRef.current.saveRecovery.ownerId !== next)) onRunRef.current(null);
        const pending = next ? await loadPendingOutputs(next) : [];
        if (!stopped && turn === epoch) setDrafts(pending);
      } catch { if (!stopped && turn === epoch) setRetentionError("Browser recovery is unavailable. Download your images before leaving this page."); }
    };
    void refresh(); window.addEventListener("focus", refresh);
    let unsubscribe: (() => void) | undefined;
    try { const subscription = createClient().auth.onAuthStateChange((_event, session) => {
      if ((ownerRef.current !== null && ownerRef.current !== (session?.user.id ?? null))
        || (runRef.current?.saveRecovery && runRef.current.saveRecovery.ownerId !== (session?.user.id ?? null))) {
        ownerRef.current = null; setOwner(null); setDrafts([]); onRunRef.current(null);
      }
      void refresh();
    }); unsubscribe = () => subscription.data.subscription.unsubscribe(); } catch { /* The authenticated endpoint still gates restore. */ }
    return () => { stopped = true; epoch++; window.removeEventListener("focus", refresh); unsubscribe?.(); };
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !owner || run?.saveRecovery?.ownerId !== owner) return;
    let stopped = false;
    void keepPendingOutput(owner, run).then(() => loadPendingOutputs(owner)).then(pending => {
      if (!stopped && ownerRef.current === owner) { setDrafts(pending); setRetentionError(null); }
    }).catch(() => { if (!stopped) setRetentionError("Browser recovery could not keep these images. Download them before leaving this page."); });
    return () => { stopped = true; };
  }, [enabled, owner, run]);
  const updateRun = (next: GenerationRun) => {
    if (next.saveRecovery?.ownerId === ownerRef.current && runRef.current?.saveRecovery?.batchId === next.saveRecovery.batchId) onRunRef.current(next);
  };
  return { owner, drafts, retentionError, updateRun, isCurrentOwner: (expected: string) => ownerRef.current === expected };
}
