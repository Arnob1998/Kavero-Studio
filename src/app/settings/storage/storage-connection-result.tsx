"use client";
import { useEffect, useRef, useState } from "react";
import { storageResultUrl, type StorageResultReason } from "@/modules/storage/connection";
import { startStorageConnection } from "@/modules/storage/start-storage-connection";
import { StorageResultView } from "./storage-result-view";
export function StorageConnectionResult({ reason, next }: { reason: StorageResultReason; next: string }) {
  const [pending, setPending] = useState(false), [failed, setFailed] = useState(false), active = useRef(true), busy = useRef(false);
  useEffect(() => { active.current = true; const restore = () => { busy.current = false; setPending(false); }; window.addEventListener("pageshow", restore); return () => { active.current = false; window.removeEventListener("pageshow", restore); }; }, []);
  async function retry() {
    if (busy.current) return;
    busy.current = true; setPending(true); setFailed(false);
    try {
      const result = await startStorageConnection(next);
      if (!active.current) return;
      if ("url" in result) window.location.assign(result.url);
      else if (result.reason === "sign-in") window.location.assign(storageResultUrl("sign-in", next));
      else { setFailed(true); busy.current = false; setPending(false); }
    } catch { if (active.current) { setFailed(true); busy.current = false; setPending(false); } }
  }
  return <StorageResultView reason={reason} next={next} pending={pending} failed={failed} onRetry={() => void retry()} />;
}
