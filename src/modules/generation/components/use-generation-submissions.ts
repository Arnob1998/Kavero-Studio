"use client";
import { useEffect, useRef, useState } from "react";
import { retainSubmission, loadSubmissions, forgetSubmission, type BrowserSubmission } from "../persistence/submission-store";
import type { SubmissionStatus } from "../services/submission-status";
import type { GenerateApiResponse, GenerateApiError, GeneratedImage, GenerationRun } from "../types";

export function useGenerationSubmissions(owner: string | null, isCurrentOwner: (owner: string) => boolean, onRestore: (run: GenerationRun) => void) {
  const [records, setRecords] = useState<BrowserSubmission[]>([]);
  const [statuses, setStatuses] = useState<Record<string, SubmissionStatus>>({});
  const [error, setError] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const ownerRef = useRef(owner); ownerRef.current = owner;
  const verifyRef = useRef(isCurrentOwner); verifyRef.current = isCurrentOwner;
  const restoreRef = useRef(onRestore); restoreRef.current = onRestore;
  const epoch = useRef(0), inFlight = useRef(false);
  const current = (account: string, turn: number) => epoch.current === turn && ownerRef.current === account && verifyRef.current(account);
  useEffect(() => {
    const turn = ++epoch.current;
    setRecords([]); setStatuses({}); setError(null); setBusy(null); setActiveKey(null);
    if (owner) void loadSubmissions(owner).then(rows => { if (current(owner, turn)) setRecords(rows); })
      .catch(() => { if (current(owner, turn)) setError("Browser submission recovery is unavailable. No new generation will start until its identity can be retained."); });
    return () => { epoch.current++; };
  }, [owner]);

  const submit = async (body: Record<string, unknown>, kind: BrowserSubmission["kind"], expectedOwner: string | null) => {
    const account = ownerRef.current, turn = epoch.current;
    if (!account || account !== expectedOwner || !current(account, turn)) throw new Error("Verify your signed-in account before generating.");
    if (inFlight.current) throw new Error("A generation request is already in progress.");
    const key = body.clientRunId;
    if (typeof key !== "string" || !key) throw new Error("A generation submission ID is required.");
    inFlight.current = true; setActiveKey(key);
    try {
      // Fail before paid work if the browser cannot retain the identity. Never retain request/image bytes here.
      await retainSubmission({ ownerId: account, clientRunId: key, createdAt: new Date().toISOString(), kind });
      if (!current(account, turn)) throw new Error("Generation account changed. No new request was started.");
      const retained = await loadSubmissions(account);
      if (current(account, turn)) setRecords(retained);
      if (!current(account, turn)) throw new Error("Generation account changed.");
      const response = await fetch("/api/generate", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "x-kavero-generation-owner": account }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => ({ error: "The generation response could not be read. Check its status; do not repeat the request." })) as Partial<GenerateApiResponse> & GenerateApiError;
      if (response.ok && !Array.isArray(payload.images)) throw new Error("Generation outcome is unconfirmed. Check its status instead of generating again.");
      if (!current(account, turn)) throw new Error("Generation account changed. Check the original account for its result.");
      const variants = new Set(payload?.images?.map(image => image.variant));
      if (response.ok && variants.size === Number(body.count) && payload?.saveRecovery?.outputs.length
        && payload.saveRecovery.outputs.every(output => output.state === "saved")) {
        // Returned and saved results need no unresolved browser notice.
        void forgetSubmission(account, key).then(() => loadSubmissions(account)).then(rows => {
          if (current(account, turn)) setRecords(rows);
        }).catch(() => {});
      }
      if (!current(account, turn)) throw new Error("Generation account changed.");
      return { response, payload };
    } finally { inFlight.current = false; if (current(account, turn)) setActiveKey(null); }
  };

  const check = async (key: string) => {
    const account = ownerRef.current, turn = epoch.current;
    if (!account || !current(account, turn)) return;
    setBusy(key); setError(null);
    try {
      const response = await fetch(`/api/generation-submissions?clientRunId=${encodeURIComponent(key)}`, { cache: "no-store", credentials: "same-origin",
        headers: { "x-kavero-generation-owner": account } });
      const payload = await response.json();
      if (!current(account, turn)) return;
      if (!response.ok || payload.ownerId !== account || payload.clientRunId !== key) throw new Error(payload.error ?? "Submission status could not be verified.");
      setStatuses(previous => ({ ...previous, [key]: payload }));
    } catch (cause) { if (current(account, turn)) setError(cause instanceof Error ? cause.message : "Status unavailable. Do not repeat this submission."); }
    finally { if (current(account, turn)) setBusy(null); }
  };

  const recover = async (key: string) => {
    const account = ownerRef.current, turn = epoch.current, status = statuses[key];
    if (!account || !current(account, turn) || status?.ownerId !== account || !status.run) return;
    const available = status.outputs.filter(output => output.state === "saved" && output.contentUrl);
    setBusy(key); setError(null);
    try {
      const images: GeneratedImage[] = [];
      let unavailable = false;
      // Serial explicit reads avoid loading full originals in background status checks.
      for (const output of available) {
        try {
        const expected = `/api/gallery/images/${encodeURIComponent(output.imageId)}/content`;
        if (output.contentUrl !== expected) throw new Error("Invalid recovery image reference.");
        const response = await fetch(expected, { cache: "no-store", credentials: "same-origin", headers: { "x-kavero-generation-owner": account } });
        if (!response.ok) throw new Error("A saved image is unavailable. Check its original storage connection.");
        const blob = await response.blob();
        if (!current(account, turn)) return;
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob);
        });
        images.push({ id: output.outputId, variant: output.variant, mimeType: output.mimeType, dataUrl });
        } catch { unavailable = true; }
      }
      if (unavailable && current(account, turn)) setError("Some saved images could not be read. Check their original storage connection; readable images were retained.");
      if (!images.length || !current(account, turn)) return;
      restoreRef.current({ ...status.run, ownerId: account, images, saveRecovery: { ownerId: account, batchId: status.submissionId,
        outputs: available.filter(output => images.some(image => image.id === output.outputId)).map(output => ({ imageId: output.imageId, outputId: output.outputId, state: "saved" })) },
        warnings: ["Recovered confirmed saved images without generating again. Any missing outputs remain unresolved."] });
    } catch (cause) { if (current(account, turn)) setError(cause instanceof Error ? cause.message : "Saved output recovery failed."); }
    finally { if (current(account, turn)) setBusy(null); }
  };
  return { records: owner ? records.filter(row => row.ownerId === owner && row.clientRunId !== activeKey) : [], statuses: owner ? statuses : {}, error, busy, submit, check, recover };
}
