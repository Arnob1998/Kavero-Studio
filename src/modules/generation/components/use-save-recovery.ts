"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { draftKey, reconcileRun, visibleTo } from "../persistence/recovery";
import type { SubmissionStatus } from "../services/submission-status";
import { createClient } from "@/lib/supabase/client";
import type { GenerationRun } from "../types";
import { keepPendingOutput, loadPendingOutputs } from "../persistence/pending-output-store";

export function useSaveRecovery(enabled: boolean, run: GenerationRun | null, onRun: (run: GenerationRun | null) => void) {
  const [owner, setOwner] = useState<string | null>(null);
  const [pendingRuns, setDrafts] = useState<GenerationRun[]>([]);
  const [readUnavailable, setReadUnavailable] = useState(false);
  const [writeFailed, setWriteFailed] = useState(false);
  const retentionError = writeFailed
    ? "Browser recovery could not keep these images. Download them before leaving this page."
    : readUnavailable ? "Browser recovery is unavailable. Download your images before leaving this page." : null;
  const ownerRef = useRef(owner);
  const runRef = useRef(run); runRef.current = run;
  const onRunRef = useRef(onRun); onRunRef.current = onRun;
  const draftRead = useRef(0);

  // Focus, retention and receipt reconciliation can finish in a different order.
  const refreshDrafts = useCallback(async (account: string) => {
    if (ownerRef.current !== account) return;
    const read = ++draftRead.current;
    try {
      const pending = await loadPendingOutputs(account);
      if (read !== draftRead.current || ownerRef.current !== account) return;
      setDrafts(pending);
      setReadUnavailable(false);
    } catch {
      if (read === draftRead.current && ownerRef.current === account) setReadUnavailable(true);
    }
  }, []);

  useEffect(() => {
    const changeOwner = (next: string | null) => {
      if (ownerRef.current === next && next !== null) return;
      draftRead.current++;
      ownerRef.current = next;
      setOwner(next);
      setDrafts([]);
      setReadUnavailable(false);
      setWriteFailed(false);
    };
    if (!enabled) { changeOwner(null); return; }
    let stopped = false, epoch = 0;
    let sessionOwner: string | null | undefined;
    const invalidate = () => {
      epoch++;
      changeOwner(null);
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
        changeOwner(next);
        if (runRef.current && !visibleTo(runRef.current, next)) onRunRef.current(null);
        if (next) await refreshDrafts(next);
      } catch { if (!stopped && turn === epoch) setReadUnavailable(true); }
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
    return () => { stopped = true; epoch++; draftRead.current++; window.removeEventListener("focus", refresh); unsubscribe?.(); };
  }, [enabled, refreshDrafts]);
  useEffect(() => {
    if (!enabled || !owner || !run || !draftKey(run, owner)) return;
    let stopped = false;
    void keepPendingOutput(owner, run).then(async () => {
      if (stopped || ownerRef.current !== owner) return;
      setWriteFailed(false);
      await refreshDrafts(owner);
    }).catch(() => {
      if (!stopped && ownerRef.current === owner) setWriteFailed(true);
    });
    return () => { stopped = true; };
  }, [enabled, owner, run, refreshDrafts]);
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
      await refreshDrafts(status.ownerId);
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
