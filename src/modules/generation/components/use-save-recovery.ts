"use client";
import { useEffect, useRef, useState } from "react";
import { draftKey, reconcileRun, visibleTo } from "../persistence/recovery";
import type { SubmissionStatus } from "../services/submission-status";
import { createClient } from "@/lib/supabase/client";
import type { GenerationRun } from "../types";
import { keepPendingOutput, loadPendingOutputs } from "../persistence/pending-output-store";

export function useSaveRecovery(enabled: boolean, run: GenerationRun | null, onRun: (run: GenerationRun | null) => void) {
  const [owner, setOwner] = useState<string | null>(null);
  const [pendingRuns, setDrafts] = useState<GenerationRun[]>([]);
  const [retentionError, setRetentionError] = useState<string | null>(null);
  const ownerRef = useRef(owner);
  const runRef = useRef(run); runRef.current = run;
  const onRunRef = useRef(onRun); onRunRef.current = onRun;
  useEffect(() => {
    if (!enabled) { ownerRef.current = null; setOwner(null); setDrafts([]); return; }
    let stopped = false, epoch = 0;
    let sessionOwner: string | null | undefined;
    const invalidate = () => {
      epoch++;
      ownerRef.current = null;
      setOwner(null);
      setDrafts([]);
      setRetentionError(null);
      onRunRef.current(null);
    };
    const refresh = async () => {
      if (sessionOwner === null) return;
      const turn = ++epoch;
      try {
        const response = await fetch("/api/generation-saves", { cache: "no-store" });
        if (!response.ok) throw new Error();
        const payload = await response.json();
        if (stopped || turn !== epoch) return;
        const next = typeof payload.ownerId === "string" ? payload.ownerId : null;
        if (sessionOwner !== undefined && next !== sessionOwner) { invalidate(); return; }
        ownerRef.current = next; setOwner(next); setDrafts([]);
        if (runRef.current && !visibleTo(runRef.current, next)) onRunRef.current(null);
        const pending = next ? await loadPendingOutputs(next) : [];
        if (!stopped && turn === epoch) setDrafts(pending);
      } catch { if (!stopped && turn === epoch) setRetentionError("Browser recovery is unavailable. Download your images before leaving this page."); }
    };
    void refresh(); window.addEventListener("focus", refresh);
    let unsubscribe: (() => void) | undefined;
    try { const subscription = createClient().auth.onAuthStateChange((_event, session) => {
      if (stopped) return;
      sessionOwner = session?.user.id ?? null;
      if (sessionOwner === null || (ownerRef.current && ownerRef.current !== sessionOwner) ||
          (runRef.current && !visibleTo(runRef.current, sessionOwner))) invalidate();
      void refresh();
    }); unsubscribe = () => subscription.data.subscription.unsubscribe(); } catch { /* The authenticated endpoint still gates restore. */ }
    return () => { stopped = true; epoch++; window.removeEventListener("focus", refresh); unsubscribe?.(); };
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !owner || !run || !draftKey(run, owner)) return;
    let stopped = false;
    void keepPendingOutput(owner, run).then(() => loadPendingOutputs(owner)).then(pending => {
      if (!stopped && ownerRef.current === owner) { setDrafts(pending); setRetentionError(null); }
    }).catch(() => { if (!stopped) setRetentionError("Browser recovery could not keep these images. Download them before leaving this page."); });
    return () => { stopped = true; };
  }, [enabled, owner, run]);
  const updateRun = (next: GenerationRun) => {
    const account = ownerRef.current;
    const active = runRef.current;
    const key = draftKey(active, account);
    if (key && active?.saveRecovery && next.saveRecovery && draftKey(next, account) === key) onRunRef.current(next);
  };
  const reconcile = async (status: SubmissionStatus) => {
    if (ownerRef.current !== status.ownerId) return;
    const active = runRef.current;
    if (active) {
      const next = reconcileRun(active, status);
      if (next !== active) { onRunRef.current(next); return; }
    }
    const drafts = await loadPendingOutputs(status.ownerId);
    for (const draft of drafts) {
      const next = reconcileRun(draft, status);
      if (next === draft || ownerRef.current !== status.ownerId) continue;
      await keepPendingOutput(status.ownerId, next);
      const pending = await loadPendingOutputs(status.ownerId);
      if (ownerRef.current === status.ownerId) setDrafts(pending);
    }
  };
  const drafts = pendingRuns.flatMap(draft => {
    const key = draftKey(draft, owner);
    return key ? [{ key, prompt: draft.prompt }] : [];
  });
  const restoreDraft = (key: string) => {
    if (!key || !enabled || !owner || ownerRef.current !== owner) return null;
    const retained = pendingRuns.find(draft => draftKey(draft, owner) === key);
    return retained ? { ...retained, restoredDraft: true } : null;
  };
  return { owner, drafts, selectedKey: draftKey(run, owner) ?? "", restoreDraft,
    retentionError, updateRun, reconcile, isCurrentOwner: (expected: string) => ownerRef.current === expected };
}
