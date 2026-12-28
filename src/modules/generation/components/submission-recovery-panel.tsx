"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/base/buttons/button";
import type { BrowserSubmission } from "../persistence/submission-store";
import type { SubmissionStatus } from "../services/submission-status";
import { revision, summarize } from "../persistence/recovery";
import { hideNotice, loadNotices, type Notice } from "../persistence/recovery-notices";

function description(status: SubmissionStatus) {
  const result = summarize(status);
  return [
    result.saved + " saved", result.cancelled + " cancelled before dispatch",
    result.unconfirmed + " unconfirmed", result.failed ? result.failed + " failed to save" : "",
    result.empty ? result.empty + " returned no images" : "",
    result.deleted ? result.deleted + " removed from Gallery and will not be recreated" : "",
  ].filter(Boolean).join(" · ");
}

export function SubmissionRecoveryPanel({ ownerId, records, statuses, busy, error, onCheck, inspect, onRecover }: {
  ownerId?: string | null; records: BrowserSubmission[]; statuses: Record<string, SubmissionStatus>; busy: string | null; error: string | null;
  onCheck: (key: string) => void;
  inspect?: (key: string) => Promise<SubmissionStatus | undefined>; onRecover: (key: string) => void;
}) {
  const [hidden, setHidden] = useState<Notice[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [problem, setProblem] = useState("");
  const check = useRef(inspect);
  check.current = inspect;
  const version = useRef(0);
  useEffect(() => {
    if (!ownerId) return;
    let stopped = false;
    const refresh = async () => {
      const turn = ++version.current;
      try {
        const rows = await loadNotices(ownerId);
        if (stopped || turn !== version.current) return;
        setHidden(rows);
        for (const row of rows) {
          if (stopped || turn !== version.current) return;
          await check.current?.(row.clientRunId);
        }
      } catch { if (!stopped) setProblem("Recovery history could not be loaded. Your originals are unchanged."); }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { stopped = true; window.removeEventListener("focus", refresh); };
  }, [ownerId]);

  const dismiss = async (record: BrowserSubmission) => {
    if (ownerId !== record.ownerId) return;
    try {
      const snapshot = statuses[record.clientRunId] ?? await inspect?.(record.clientRunId);
      const row = { ...record, revision: revision(snapshot) };
      await hideNotice(row);
      version.current++;
      setHidden(rows => [...rows.filter(item => item.clientRunId !== row.clientRunId), row]);
      setExpanded(false);
      setProblem("");
    } catch { setProblem("Could not hide this notice. You can still check its status."); }
  };
  const dismissed = new Map(hidden.filter(row => row.ownerId === ownerId).map(row => [row.clientRunId, row]));
  const all = new Map<string, BrowserSubmission>(dismissed);
  for (const row of records) if (!ownerId || row.ownerId === ownerId) all.set(row.clientRunId, row);
  const visible: BrowserSubmission[] = [], history: BrowserSubmission[] = [];
  for (const [key, row] of all) {
    const previous = dismissed.get(key);
    (previous && (!statuses[key] || previous.revision === revision(statuses[key])) ? history : visible).push(row);
  }
  if (!all.size && !error && !problem) return null;

  function entry(record: BrowserSubmission, canDismiss: boolean) {
    const key = record.clientRunId;
    const status = statuses[key];
    return <div key={key} className="flex flex-wrap items-center justify-between gap-3 border-t border-separator-border pt-3">
      <div className="min-w-0">
        <p className="text-caption-1-semibold capitalize">{record.kind} · {new Date(record.createdAt).toLocaleString()}</p>
        <p className="mt-1 text-body-regular text-text-secondary">{status ? description(status) : "Status has not been checked."}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="small" variant="secondary" disabled={busy !== null} onClick={() => onCheck(key)}>
          {busy === key ? "Checking…" : "Check status"}
        </Button>
        {status && summarize(status).saved > 0 &&
          <Button size="small" variant="secondary" disabled={busy !== null} onClick={() => onRecover(key)}>Open saved images</Button>}
        {canDismiss && ownerId && <Button size="small" variant="secondary" disabled={busy !== null} onClick={() => void dismiss(record)}>Dismiss recovery notice</Button>}
      </div>
    </div>;
  }
  return <aside aria-label="Generation recovery" className="mx-auto mb-5 flex w-full max-w-3xl flex-col gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-4 text-start text-body-regular text-text-primary">
    {visible.length > 0 && <>
      <h2 className="text-headline-medium">Check previous generation</h2>
      <p className="text-text-secondary">Checking never generates images. Starting a new generation for missing images may cost extra.</p>
      {visible.map(row => entry(row, true))}
    </>}
    {(error || problem) && <p role="alert" className="text-text-error-primary">{error || problem}</p>}
    {history.length > 0 && <Button size="small" variant="secondary" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>Recovery history ({history.length})</Button>}
    {expanded && history.map(row => entry(row, false))}
  </aside>;
}
