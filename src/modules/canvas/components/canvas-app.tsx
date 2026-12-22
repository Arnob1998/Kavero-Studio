"use client";

import { EditorContext } from "@/modules/canvas/state/context";
import { useCanvasState } from "@/modules/canvas/hooks/use-canvas";
import { useDesigns } from "@/modules/canvas/hooks/use-designs";
import { useRouter } from "@/modules/canvas/hooks/use-router";
import { Editor } from "@/modules/canvas/components/editor";
import { Home } from "@/modules/canvas/components/home";
import { useCallback, useEffect, useRef, useState } from "react";
import { saveCanvasDraft } from "@/modules/canvas/state/drafts";
import { createClient } from "@/lib/supabase/client";
import { LockKeyhole, Sparkles } from "lucide-react";
import { canvasToolFailure, canvasToolSuccess, type CanvasToolName } from "@/modules/canvas/actions/canvas-tool-registry";
import { getCanvasAccessPolicyDecision } from "@/modules/canvas/utils/canvas-access-policy";
import type { DeploymentProfile } from "@/lib/deployment-profile";
import { SiteNav } from "@/components/site-nav";
import { usePathname } from "next/navigation";
import styles from "./canvas-app.module.css";

interface ClientAppProps {
  initialDesignId?: string | null;
}

type CanvasAccessStatus = {
  authenticated: boolean;
  deploymentProfile?: DeploymentProfile;
  drive: {
    connected: boolean;
    reconnectRequired: boolean;
  };
};

export function ClientApp({ initialDesignId = null }: ClientAppProps) {
  const pathname = usePathname();
  const [ownerId, setOwnerId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    let authEvent = 0;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      authEvent++;
      setOwnerId(session?.user.id ?? null);
      if (session) window.dispatchEvent(new Event("kavero:session-recovered"));
    });
    const initialEvent = authEvent;
    void supabase.auth.getUser().then(({ data: { user } }) => {
      if (!cancelled && initialEvent === authEvent) setOwnerId(user?.id ?? null);
    }).catch(() => { if (!cancelled && initialEvent === authEvent) setOwnerId(null); });
    return () => { cancelled = true; subscription.unsubscribe(); };
  }, []);
  return (
    <div className={styles.shell}>
      {pathname === "/canvas" && <header className={styles.header}><SiteNav activeLabel="Canvas" /></header>}
      <div className={styles.workspace}>
        {ownerId === undefined ? <p>Loading...</p> :
          <CanvasWorkspace key={ownerId ?? "signed-out"} ownerId={ownerId} initialDesignId={initialDesignId} />}
      </div>
    </div>
  );
}

function CanvasWorkspace({ initialDesignId = null, ownerId }: ClientAppProps & { ownerId: string | null }) {
  const draftScope = useRef<{ writerId: string; previousWriterId?: string }>({ writerId: crypto.randomUUID() });
  const scopeReady = useRef(false);
  useEffect(() => {
    if (scopeReady.current || !ownerId) return;
    scopeReady.current = true;
    try {
      const key = `kavero-canvas-writer:${ownerId}`;
      draftScope.current.previousWriterId = sessionStorage.getItem(key) ?? undefined;
      sessionStorage.setItem(key, draftScope.current.writerId);
    } catch {
      storageErrorRef.current("Browser recovery across reloads is unavailable. Download a recovery copy before closing this tab.");
    }
  }, [ownerId]);
  const { navigate, designId } = useRouter(initialDesignId);
  const [editorError, setEditorError] = useState<string | null>(null);
  const activeDesignIdRef = useRef<string | null>(null);
  const canvasSizeRef = useRef({ width: 1080, height: 1080 });
  const scheduleCloudSaveRef = useRef<() => void>(() => {});
  const updatePageDraftRef = useRef<(pageId: string, canvasJson: string) => void>(() => {});
  const draftVersionRef = useRef<(pageId: string) => { baseUpdatedAt: string; baseDesignUpdatedAt: string } | undefined>(
    () => undefined,
  );
  const storageErrorRef = useRef<(message: string | null) => void>(() => {});
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearDesignErrorRef = useRef<() => void>(() => {});
  const showError = useCallback((message: string) => {
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    setEditorError(message);
    errorTimerRef.current = setTimeout(() => {
      setEditorError(null);
      clearDesignErrorRef.current();
      errorTimerRef.current = null;
    }, 5200);
  }, []);
  const handleCanvasChange = useCallback(
    (pageId: string, canvasJson: string, meta: { width: number; height: number }) => {
      const activeDesignId = activeDesignIdRef.current;
      if (!ownerId || !activeDesignId || !canvasJson || canvasJson === "{}") return;
      const version = draftVersionRef.current(pageId);
      if (!version) return;

      canvasSizeRef.current = meta;
      updatePageDraftRef.current(pageId, canvasJson);
      void saveCanvasDraft({
        ownerId,
        writerId: draftScope.current.writerId,
        ...version,
        designId: activeDesignId,
        pageId,
        canvasJson,
        width: meta.width,
        height: meta.height,
      }).catch((error) => {
        console.error("Unable to save local canvas draft:", error);
        storageErrorRef.current("Local recovery is unavailable. Keep this tab open until your changes are saved.");
      });
      scheduleCloudSaveRef.current();
    },
    [ownerId],
  );
  const canvasState = useCanvasState({ onCanvasChange: handleCanvasChange, onError: showError });
  canvasSizeRef.current = {
    width: canvasState.canvasWidth,
    height: canvasState.canvasHeight,
  };
  const [accessStatus, setAccessStatus] = useState<CanvasAccessStatus | null>(null);
  const accessDecision = accessStatus ? getCanvasAccessPolicyDecision(accessStatus) : null;
  const canvasAllowed = accessDecision?.allowed ?? false;
  const designState = useDesigns(
    canvasState.getCanvasJSONForPage,
    Boolean(canvasAllowed && ownerId),
    () => canvasSizeRef.current,
    showError,
    ownerId ?? undefined,
    draftScope.current,
  );
  draftVersionRef.current = designState.getDraftVersion;
  storageErrorRef.current = designState.setStorageError;

  const clearError = useCallback(() => {
    if (errorTimerRef.current) {
      clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
    setEditorError(null);
    clearDesignErrorRef.current();
  }, []);

  useEffect(() => {
    clearDesignErrorRef.current = designState.clearError;
  }, [designState.clearError]);

  useEffect(() => {
    return () => {
      if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    };
  }, []);

  useEffect(() => {
    activeDesignIdRef.current = designState.activeDesign?.id ?? null;
  }, [designState.activeDesign?.id]);

  useEffect(() => {
    scheduleCloudSaveRef.current = designState.scheduleSave;
  }, [designState.scheduleSave]);

  useEffect(() => {
    updatePageDraftRef.current = designState.updatePageDraft;
  }, [designState.updatePageDraft]);

  useEffect(() => {
    let cancelled = false;
    let sequence = 0;
    const refreshAccess = () => {
      const request = ++sequence;
      void fetch("/api/workspace/status")
      .then((response) => {
        if (!response.ok) throw new Error("Unable to check canvas access.");
        return response.json() as Promise<CanvasAccessStatus>;
      })
      .then((status) => {
        if (!cancelled && sequence === request) setAccessStatus(status);
      })
      .catch(() => {
        if (!cancelled && sequence === request) {
          setAccessStatus((previous) => previous ?? {
            authenticated: false,
            drive: { connected: false, reconnectRequired: false },
          });
        }
      });
    };
    refreshAccess();
    window.addEventListener("online", refreshAccess);
    window.addEventListener("kavero:session-recovered", refreshAccess);
    return () => {
      cancelled = true;
      window.removeEventListener("online", refreshAccess);
      window.removeEventListener("kavero:session-recovered", refreshAccess);
    };
  }, []);

  // Load Google Fonts
  useEffect(() => {
    void import("webfontloader").then(({ default: WebFont }) => {
      WebFont.load({
        google: {
          families: [
            "Inter:400,500,600,700",
            "Playfair Display:400,500,600,700,800,900",
            "Montserrat:400,500,600,700,800,900",
            "Poppins:400,500,600,700",
            "Roboto:400,500,700",
            "Open Sans:400,600,700",
            "Lora:400,700",
            "Raleway:400,500,600",
            "Source Sans Pro:400,600,700",
            "Merriweather:400,700",
          ],
        },
      });
    });
  }, []);

  // Load design from URL on initial load and when designId changes
  useEffect(() => {
    if (designId && canvasAllowed && !designState.loading) {
      if (designState.activeDesign?.id !== designId || designState.pages.length === 0) {
        designState.loadDesign(designId);
      }
    }
  }, [designId, canvasAllowed, designState.loading]);

  // Sync canvas size to the loaded design's dimensions
  useEffect(() => {
    if (designState.activeDesign) {
      const { width, height } = designState.activeDesign;
      if (width && height && (width !== canvasState.canvasWidth || height !== canvasState.canvasHeight)) {
        canvasState.setCanvasSize(width, height);
      }
    }
  }, [designState.activeDesign?.id]);

  // Auto-activate first page when pages load and canvases are registered
  useEffect(() => {
    if (designState.pages.length > 0 && !canvasState.activeCanvasId) {
      canvasState.setActiveCanvas(designState.pages[0].id);
    }
  }, [designState.pages, canvasState.activeCanvasId]);

  if (!accessStatus || (canvasAllowed && designState.loading)) {
    return (
      <div className="flex items-center justify-center h-full bg-surface">
        <div className="text-center">
          <div className="mx-auto mb-3 h-6 w-6 animate-spin rounded-full border-2 border-accent/30 border-t-accent" />
          <p className="text-text-secondary text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  if (!canvasAllowed) {
    const decision = accessDecision ?? getCanvasAccessPolicyDecision(accessStatus);

    return (
      <main className="relative min-h-full overflow-hidden bg-black px-5 py-20 font-sans text-white [isolation:isolate]">
        <div
          className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(circle_at_50%_42%,rgb(255_255_255_/_0.075),transparent_30%),linear-gradient(90deg,rgb(0_0_0_/_0.94),transparent_38%,transparent_62%,rgb(0_0_0_/_0.92)),linear-gradient(180deg,rgb(0_0_0),rgb(9_9_9)_48%,rgb(0_0_0))]"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-0 z-0 opacity-35 [background-image:linear-gradient(rgb(255_255_255_/_0.055)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255_/_0.055)_1px,transparent_1px)] [background-size:96px_96px]"
          aria-hidden="true"
        />
        <section className="relative z-10 mx-auto grid min-h-[calc(100svh-10rem)] w-full max-w-[980px] place-items-center text-center">
          <div className="w-[min(560px,calc(100vw-28px))] overflow-hidden rounded-2xl border border-white/[0.11] bg-black/42 text-white shadow-[0_34px_150px_rgb(0_0_0_/_0.72),inset_0_1px_0_rgb(255_255_255_/_0.055)] backdrop-blur-2xl">
            <div className="px-7 py-8">
              <div className="mx-auto mb-6 grid h-14 w-14 place-items-center rounded-2xl border border-white/[0.1] bg-white/[0.055] text-accent shadow-[inset_0_1px_0_rgb(255_255_255_/_0.12)]">
                {accessStatus.authenticated ? <Sparkles size={24} /> : <LockKeyhole size={24} />}
              </div>
              <h1 className="m-0 text-[clamp(34px,6vw,64px)] font-light leading-none tracking-normal text-white">
                {decision.title}
              </h1>
              <p className="mx-auto mt-5 max-w-[46ch] text-[15px] font-semibold leading-7 text-white/56">
                {decision.description}
              </p>
            </div>
            <div className="grid gap-3 border-t border-white/[0.08] bg-black/20 p-4 sm:grid-cols-2">
              <a
                href={decision.actionHref}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-semibold text-white shadow-[0_16px_44px_rgb(59_130_246_/_0.22)] transition hover:bg-accent-hover"
              >
                {decision.actionLabel}
              </a>
              <a
                href="/generate"
                className="inline-flex h-12 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.045] px-4 text-[14px] font-semibold text-white/66 transition hover:bg-white/[0.08] hover:text-white"
              >
                Generate
              </a>
            </div>
          </div>
        </section>
      </main>
    );
  }

  // Home / gallery view
  if (!designId) {
    return (
      <Home
        designs={designState.designs}
        hasMoreDesigns={Boolean(designState.nextDesignCursor)}
        loadingMoreDesigns={designState.loadingMoreDesigns}
        loadMoreDesigns={designState.loadMoreDesigns}
        refreshDesigns={designState.refreshDesigns}
        navigate={navigate}
        createDesign={designState.createDesign}
        deleteDesign={designState.deleteDesign}
        renameDesign={designState.renameDesign}
        error={editorError}
        clearError={clearError}
      />
    );
  }

  // Editor view
  const contextValue = {
    ...canvasState,
    ...designState,
    error: editorError ?? designState.error,
    showError,
    clearError,
    getCanvasSceneSnapshot: (options?: { includeHelpers?: boolean }) =>
      canvasState.getCanvasSceneSnapshot({
        designId: designState.activeDesign?.id ?? null,
        includeHelpers: options?.includeHelpers,
      }),
    getCanvasRelationMap: (options?: { includeHelpers?: boolean }) =>
      canvasState.getCanvasRelationMap({
        designId: designState.activeDesign?.id ?? null,
        includeHelpers: options?.includeHelpers,
      }),
    getCanvasVisualPreview: canvasState.getCanvasVisualPreview,
    executeCanvasTool: async (name: CanvasToolName, input?: unknown) => {
      if (name === "save") {
        return await designState.trySaveDesign()
          ? canvasToolSuccess("save", "Saved the current design.")
          : canvasToolFailure("save", "Changes could not be saved. Check the recovery warning.");
      }
      return canvasState.executeCanvasTool(name, input);
    },
    // activeCanvasId is the source of truth for which page is active
    activePageId: canvasState.activeCanvasId ?? designState.activePageId,
    navigate,
  };

  return (
    <EditorContext.Provider value={contextValue}>
      <div className="flex h-full min-h-0 flex-col">
      {!designState.unsynced && designState.recoverableDrafts.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-3 border-b border-amber-400/30 bg-amber-950 px-4 py-2 text-sm text-amber-100">
          <span>Unsaved work from another tab or an earlier session is available on this device.</span>
          {designState.recoverableDrafts.map(draft => (
            <button key={draft.writerId} type="button" className="underline" onClick={() => {
              if (designId) void designState.loadDesign(designId, { recoverWriterId: draft.writerId });
            }}>Recover draft from {new Date(draft.updatedAt).toLocaleString()}</button>
          ))}
        </div>
      )}
      {(designState.unsynced || designState.storageError || designState.conflict) && (
        <div role="status" className="flex flex-wrap items-center gap-3 border-b border-amber-400/30 bg-amber-950 px-4 py-2 text-sm text-amber-100">
          <span>{designState.conflict ? "This design changed elsewhere. Your local copy is still available." :
            designState.storageError ?? (designState.saving ? "Saving changes..." : "Changes are waiting to be saved.")}</span>
          <button type="button" className="underline" onClick={() => {
            const size = canvasSizeRef.current;
            const recovery = {
              format: "kavero-canvas-recovery", version: 1, designId: designState.activeDesign?.id,
              ...size, pages: designState.pages.map((page) => {
                const json = canvasState.getCanvasJSONForPage(page.id);
                return { ...page, canvas_json: json && json !== "{}" ? json : page.canvas_json };
              }),
            };
            const url = URL.createObjectURL(new Blob([JSON.stringify(recovery)], { type: "application/json" }));
            const link = document.createElement("a");
            link.href = url;
            link.download = "kavero-canvas-recovery.json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>Download recovery copy</button>
          {designState.conflict ? <button type="button" className="underline" onClick={() => {
            if (designId && window.confirm("Load the server version? Download your recovery copy first to keep the edits in this tab.")) {
              void designState.loadDesign(designId, { serverOnly: true });
            }
          }}>Load server version</button> :
            <button type="button" className="underline" disabled={designState.saving} onClick={() => void designState.saveDesign()}>Retry save</button>}
        </div>
      )}
      <div className="min-h-0 flex-1"><Editor /></div>
      </div>
    </EditorContext.Provider>
  );
}
