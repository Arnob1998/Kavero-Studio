"use client";
import type { BrowserSubmission } from "../persistence/submission-store";
import type { SubmissionStatus } from "../services/submission-status";
export function SubmissionRecoveryPanel({ records, statuses, busy, error, onCheck, onRecover }: {
  records: BrowserSubmission[]; statuses: Record<string, SubmissionStatus>; busy: string | null; error: string | null;
  onCheck: (key: string) => void; onRecover: (key: string) => void;
}) {
  if (!records.length && !error) return null;
  return <aside aria-label="Generation recovery" className="mx-auto mb-5 w-full max-w-3xl rounded-2xl border border-amber-200/20 bg-amber-100/[0.04] p-4 text-left text-sm text-white/80">
    <h2 className="font-semibold text-white">Check previous generation</h2>
    <p className="mt-1 text-xs leading-5 text-white/60">An interrupted request may still be billable. Check its status instead of generating again. Starting a new generation is a separate paid attempt.</p>
    {error && <p role="alert" className="mt-2 text-xs text-amber-100">{error}</p>}
    <div className="mt-3 space-y-3">{records.map(record => {
      const status = statuses[record.clientRunId];
      const saved = status?.outputs.filter(output => output.state === "saved").length ?? 0;
      const deleted = status?.outputs.length && status.outputs.every(output => output.state === "deleted");
      const pending = status?.variants.some(variant => ["queued", "dispatched", "unknown"].includes(variant.state));
      const message = !status ? "Status has not been checked." : deleted ? "Saved history was removed. It will not be recreated."
        : saved ? `${saved} saved image${saved === 1 ? "" : "s"} available.${pending ? " Other outcomes remain unconfirmed." : ""}`
        : pending ? "Outcome unconfirmed. A status check never starts another generation."
        : status.variants.every(v => v.state === "cancelled") ? "Queued work was cancelled before dispatch."
        : "No saved images are available. Keep any original downloads or browser save recovery.";
      return <div key={record.clientRunId} className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
        <div className="min-w-0"><p className="text-xs font-medium capitalize">{record.kind} · {new Date(record.createdAt).toLocaleString()}</p><p className="mt-1 max-w-xl text-xs leading-5 text-white/60">{message}</p></div>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy !== null} onClick={() => onCheck(record.clientRunId)} className="rounded-lg border border-white/15 px-3 py-2 text-xs disabled:opacity-50">{busy === record.clientRunId ? "Checking…" : "Check status"}</button>
          {saved > 0 && <button type="button" disabled={busy !== null} onClick={() => onRecover(record.clientRunId)} className="rounded-lg bg-white/10 px-3 py-2 text-xs disabled:opacity-50">Open saved images</button>}</div>
      </div>;
    })}</div>
  </aside>;
}
