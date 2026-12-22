"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DeploymentProfile } from "@/lib/deployment-profile";
import { storageConnectionPhase, storageConnectionSchema, storageResultUrl, storageReturnPath, type StorageConnectionStatus, type StorageNotice } from "@/modules/storage/connection";
import { StorageView } from "./storage-view";
import { startStorageConnection } from "./start-storage-connection";
export function StorageSettingsPanel({ deploymentProfile = "cloud", next = "/settings/storage", initialResult }: { deploymentProfile?: DeploymentProfile; next?: string; initialResult?: "connected" | "error" }) {
  const managed = deploymentProfile === "local-first", safeNext = storageReturnPath(next);
  const [status, setStatus] = useState<StorageConnectionStatus | null>(null);
  const [checking, setChecking] = useState(!managed), [unavailable, setUnavailable] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);
  const [connecting, setConnecting] = useState(false), [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false), [notice, setNotice] = useState<StorageNotice>(null);
  const active = useRef(true), request = useRef<AbortController | null>(null), connectingRef = useRef(false);
  const load = useCallback(async () => {
    if (managed) return;
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setChecking(true); setNotice(null);
    try {
      const response = await fetch("/api/google-drive/status", { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw Error(response.status === 401 ? "sign-in" : response.status === 429 ? "rate" : "unavailable");
      const payload = storageConnectionSchema.parse(await response.json());
      if (!active.current || controller.signal.aborted) return;
      setStatus(payload); setUnavailable(false); setSignInRequired(false);
      if (initialResult === "connected" && storageConnectionPhase(payload) === "connected") setNotice({ kind: "success", title: "Storage connected", text: "Your connection is ready for new images and design assets." });
      else if (initialResult === "error") setNotice({ kind: "error", title: "Connection wasn’t completed", text: "Try connecting your storage again when you’re ready." });
    } catch (error) {
      if (!active.current || controller.signal.aborted) return;
      const needsSignIn = error instanceof Error && error.message === "sign-in";
      setSignInRequired(needsSignIn); if (needsSignIn) setStatus(null);
      setUnavailable(true); setNotice({ kind: "error", title: "We couldn’t check your storage", text: error instanceof Error && error.message === "sign-in" ? "Sign in again, then return here to check your connection." : error instanceof Error && error.message === "rate" ? "Too many requests. Wait a moment, then try again." : "Please try again. We’ll show your last known connection until the check succeeds." });
    } finally { if (active.current && !controller.signal.aborted) setChecking(false); }
  }, [managed, initialResult]);
  useEffect(() => { active.current = true; void load(); return () => { active.current = false; request.current?.abort(); }; }, [load]);
  useEffect(() => { const restore = () => { connectingRef.current = false; setConnecting(false); }; window.addEventListener("pageshow", restore); return () => window.removeEventListener("pageshow", restore); }, []);
  async function connect() {
    if (connectingRef.current) return;
    connectingRef.current = true; setConnecting(true); setNotice(null);
    let navigating = false;
    try {
      const result = await startStorageConnection(safeNext);
      if (!active.current) return;
      window.location.assign("url" in result ? result.url : storageResultUrl(result.reason, safeNext)); navigating = true;
    } catch { if (active.current) { window.location.assign(storageResultUrl("error", safeNext)); navigating = true; } }
    finally { if (active.current && !navigating) { connectingRef.current = false; setConnecting(false); } }
  }
  async function disconnect() {
    if (disconnecting) return;
    setDisconnecting(true); setNotice(null);
    try {
      const response = await fetch("/api/google-drive/disconnect", { method: "POST", signal: AbortSignal.timeout(15_000) }), result = response.ok ? await response.json() : null;
      if (!response.ok || result?.connected !== false) throw Error("Disconnect failed");
      if (!active.current) return;
      setStatus({ connected: false, reconnectRequired: false, usage: status?.usage ?? { used: 0 }, connection: null }); setConfirmDisconnect(false);
      setNotice({ kind: "information", title: "Storage disconnected", text: "Your files remain in your storage account. Connect again whenever you need it." });
    } catch { if (active.current) setNotice({ kind: "error", title: "We couldn’t confirm the disconnect", text: "Check your connection status before trying again." }); throw Error("Disconnect failed"); }
    finally { if (active.current) setDisconnecting(false); }
  }
  return <StorageView phase={managed ? "managed" : checking ? "checking" : unavailable ? "unavailable" : storageConnectionPhase(status)} status={status} notice={notice} isConnecting={connecting} isDisconnecting={disconnecting} confirmDisconnect={confirmDisconnect} next={safeNext} signInRequired={signInRequired}
    onConnect={() => void connect()} onCheck={() => { setConfirmDisconnect(false); void load(); }} onAskDisconnect={() => { setNotice(null); setConfirmDisconnect(true); }} onCloseDisconnect={() => { setConfirmDisconnect(false); setNotice(null); }} onDisconnect={disconnect} />;
}
