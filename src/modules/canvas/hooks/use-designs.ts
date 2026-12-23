import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import type { Design, DesignSummary, Template, Page } from "@/modules/canvas/types/editor-types";
import { toDesignSummary } from "@/modules/canvas/utils/design-summary";
import { appendUniqueItems } from "@/modules/shared/list-items";
import * as designsRepository from "@/modules/canvas/persistence/designs-repository";
import {
  deleteCanvasDraftsForDesign, getCanvasDraft, markCanvasDraftSynced, advanceCanvasDraftDesignVersion, saveCanvasDraft,
  archiveCanvasDraftsForDesign, getRecoverableCanvasDrafts,
} from "@/modules/canvas/state/drafts";

const CLOUD_SAVE_DEBOUNCE_MS = 10000;

export function useDesigns(
  getCanvasJSONForPage: (pageId: string) => string,
  enabled = true,
  getCanvasSize?: () => { width: number; height: number },
  onError?: (message: string) => void,
  ownerId?: string,
  draftScope?: { writerId: string; previousWriterId?: string },
) {
  const repository = useMemo(() => designsRepository.forOwner(ownerId), [ownerId]);
  const [designs, setDesigns] = useState<DesignSummary[]>([]);
  const [nextDesignCursor, setNextDesignCursor] = useState<string | null>(null);
  const [loadingMoreDesigns, setLoadingMoreDesigns] = useState(false);
  const designListEpochRef = useRef(0);
  const loadingMoreDesignsRef = useRef(false);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [activeDesign, setActiveDesign] = useState<Design | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsynced, setUnsynced] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [recoverableDrafts, setRecoverableDrafts] = useState<{ writerId: string; updatedAt: number }[]>([]);
  const activeIdRef = useRef<string | null>(null);
  const pagesRef = useRef<Page[]>([]);
  const designRef = useRef<Design | null>(null);
  const savedPageJsonRef = useRef(new Map<string, string>());
  const needsDesignTouchRef = useRef(false);
  const activePageIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workspaceRef = useRef(0);
  const pendingCreateRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<Promise<boolean> | null>(null);
  const operationRef = useRef(false);
  const dirtyRef = useRef(false);
  const conflictRef = useRef(false);
  const latestSaveRef = useRef<() => Promise<void>>(async () => {});
  const requestedDesignRef = useRef<string | null>(null);
  const reloadRef = useRef<(id: string) => Promise<void>>(async () => {});
  pagesRef.current = pages;
  activePageIdRef.current = activePageId;

  const reportError = useCallback((message: string) => {
    setError(message);
    onError?.(message);
  }, [onError]);
  const clearError = useCallback(() => setError(null), []);
  const setDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setUnsynced(value);
  }, []);
  const flagConflict = useCallback(() => {
    conflictRef.current = true;
    setConflict(true);
    reportError("This design changed elsewhere. Download your recovery copy before loading the server version.");
  }, [reportError]);
  const resetWorkspace = useCallback(() => {
    workspaceRef.current++;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    activeIdRef.current = null;
    requestedDesignRef.current = null;
    designRef.current = null;
    savedPageJsonRef.current.clear();
    needsDesignTouchRef.current = false;
    setActiveDesign(null);
    pagesRef.current = [];
    setPages([]);
    setActivePageId(null);
    setSaving(false);
    setDirty(false);
    conflictRef.current = false;
    setConflict(false);
    setError(null);
    setRecoverableDrafts([]);
  }, [setDirty]);

  useEffect(() => {
    const initialEpoch = ++designListEpochRef.current;
    loadingMoreDesignsRef.current = false;
    setLoadingMoreDesigns(false);
    setNextDesignCursor(null);
    resetWorkspace();
    setDesigns([]);
    setTemplates([]);
    if (!enabled) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    void Promise.all([repository.listDesigns(), repository.listTemplates()])
      .then(([d, t]) => {
        if (cancelled) return;
        setTemplates(t);
        if (initialEpoch === designListEpochRef.current) {
          setDesigns(current => appendUniqueItems(current, d.designs.map(toDesignSummary)));
          setNextDesignCursor(d.nextCursor);
        }
      })
      .catch(() => { if (!cancelled && initialEpoch === designListEpochRef.current) reportError("Unable to load canvas data."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => {
      cancelled = true;
      designListEpochRef.current++;
      workspaceRef.current++;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [enabled, repository, resetWorkspace, reportError]);

  const loadDesignPage = useCallback(async (reset: boolean, recovering = false) => {
    if (!reset && (!nextDesignCursor || loadingMoreDesignsRef.current)) return;
    const epoch = reset ? ++designListEpochRef.current : designListEpochRef.current;
    loadingMoreDesignsRef.current = true;
    setLoadingMoreDesigns(true);
    try {
      const page = reset ? await repository.refreshDesigns() : await repository.listDesigns(nextDesignCursor!);
      if (epoch !== designListEpochRef.current) return;
      setDesigns((current) => reset ? page.designs.map(toDesignSummary) : appendUniqueItems(current, page.designs.map(toDesignSummary)));
      setNextDesignCursor(page.nextCursor);
      return true;
    } catch (error) {
      if (!recovering && epoch === designListEpochRef.current) reportError(error instanceof Error ? error.message : "Unable to load more designs.");
    } finally {
      if (epoch === designListEpochRef.current) { loadingMoreDesignsRef.current = false; setLoadingMoreDesigns(false); }
    }
  }, [nextDesignCursor, repository, reportError]);
  const loadMoreDesigns = useCallback(async () => { await loadDesignPage(false); }, [loadDesignPage]);
  const refreshDesigns = useCallback(async () => { await loadDesignPage(true); }, [loadDesignPage]);

  const updatePageDraft = useCallback((pageId: string, canvasJson: string) => {
    if (!pagesRef.current.some((p) => p.id === pageId)) return;
    const next = pagesRef.current.map((page) => page.id === pageId ? { ...page, canvas_json: canvasJson } : page);
    pagesRef.current = next;
    setPages(next);
    setDirty(true);
  }, [setDirty]);

  const saveSnapshot = useCallback(async (): Promise<boolean> => {
    // A second explicit save takes a fresh snapshot after the first completes.
    const requestedWorkspace = workspaceRef.current;
    while (pendingSaveRef.current) await pendingSaveRef.current;
    if (requestedWorkspace !== workspaceRef.current) return false;
    if (!enabled || !activeIdRef.current || conflictRef.current) return false;
    const workspace = workspaceRef.current;
    const currentDesignId = activeIdRef.current;
    const baseDesign = designRef.current;
    if (!baseDesign) return false;
    const isCurrent = () => workspaceRef.current === workspace && activeIdRef.current === currentDesignId;
    const currentPages = pagesRef.current.map((page) => {
      const mounted = getCanvasJSONForPage(page.id);
      return { page, json: mounted && mounted !== "{}" ? mounted : page.canvas_json };
    });
    const firstPageJson = currentPages[0]?.json ?? "{}";
    const dimensions = getCanvasSize?.();
    const size = dimensions ? { ...dimensions } : undefined;
    const changedPages = currentPages.filter(({ page, json }) => savedPageJsonRef.current.get(page.id) !== json);
    const mirrorChanged = firstPageJson !== baseDesign.canvas_json;
    const sizeChanged = Boolean(size && (size.width !== baseDesign.width || size.height !== baseDesign.height));
    if (!changedPages.length && !mirrorChanged && !sizeChanged && !needsDesignTouchRef.current && !dirtyRef.current) return true;
    const task = (async () => {
      setSaving(true);
      setError(null);
      try {
        for (const { page, json } of changedPages) {
          if (!isCurrent()) return false;
          const receipt = await repository.savePageChanges(page.id, {
            canvas_json: json,
            expected_updated_at: page.updated_at,
          });
          if (!isCurrent()) return false;
          savedPageJsonRef.current.set(page.id, json);
          needsDesignTouchRef.current = true;
          const next = pagesRef.current.map((p) => p.id === receipt.id ? {
            ...p, updated_at: receipt.updated_at,
            canvas_json: p.canvas_json === page.canvas_json ? json : p.canvas_json,
          } : p);
          pagesRef.current = next;
          setPages(next);
          await markCanvasDraftSynced(currentDesignId, page.id, json, ownerId, {
            previous: page.updated_at, saved: receipt.updated_at, acknowledge: false, writerId: draftScope?.writerId,
          }).catch(() => setStorageError("Canvas saved, but local recovery storage could not be updated."));
        }
        if (!isCurrent()) return false;
        if (mirrorChanged || sizeChanged || needsDesignTouchRef.current) {
          const changes = {
            ...(mirrorChanged ? { canvas_json: firstPageJson } : {}),
            ...(sizeChanged && size ? { width: size.width, height: size.height } : {}),
          };
          const receipt = await repository.saveDesignChanges(currentDesignId, {
            ...changes, ...(!mirrorChanged && !sizeChanged ? { touch: true } : {}), expected_updated_at: baseDesign.updated_at,
          });
          if (!isCurrent()) return false;
          const updated = { ...baseDesign, ...changes, updated_at: receipt.updated_at };
          needsDesignTouchRef.current = false;
          designRef.current = updated;
          setDesigns((prev) => [toDesignSummary(updated), ...prev.filter((d) => d.id !== updated.id)]);
          setActiveDesign((current) => current ? { ...current, updated_at: updated.updated_at } : current);
          await advanceCanvasDraftDesignVersion(currentDesignId, ownerId, baseDesign.updated_at, updated.updated_at, draftScope?.writerId)
            .catch(() => setStorageError("Canvas saved, but local recovery storage could not be updated."));
        }
        for (const { page, json } of currentPages) {
          await markCanvasDraftSynced(currentDesignId, page.id, json, ownerId, {
            previous: page.updated_at, saved: pagesRef.current.find((p) => p.id === page.id)?.updated_at ?? page.updated_at,
            writerId: draftScope?.writerId,
            ...size,
          }).catch(() => setStorageError("Canvas saved, but local recovery storage could not be updated."));
        }
        if (!isCurrent()) return false;
        const liveSize = getCanvasSize?.();
        const changed = currentPages.some(({ page, json }) =>
          pagesRef.current.find((p) => p.id === page.id)?.canvas_json !== json)
          || Boolean(size && liveSize && (size.width !== liveSize.width || size.height !== liveSize.height));
        setDirty(changed);
        return true;
      } catch (e) {
        if (isCurrent()) {
          setDirty(true);
          if (e && typeof e === "object" && "status" in e && (e.status === 409 || e.status === 428)) flagConflict();
          else reportError(e instanceof Error ? e.message : "Unable to sync canvas changes.");
        }
        return false;
      } finally {
        if (isCurrent()) setSaving(false);
      }
    })();
    pendingSaveRef.current = task;
    try { return await task; }
    finally { if (pendingSaveRef.current === task) pendingSaveRef.current = null; }
  }, [enabled, repository, ownerId, draftScope, getCanvasJSONForPage, getCanvasSize, reportError, flagConflict, setDirty]);
  const saveDesign = useCallback(async () => { await saveSnapshot(); }, [saveSnapshot]);
  latestSaveRef.current = saveDesign;

  useEffect(() => {
    const retry = () => {
      if (dirtyRef.current && !conflictRef.current) void latestSaveRef.current();
      else if (!activeIdRef.current && requestedDesignRef.current) void reloadRef.current(requestedDesignRef.current);
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) { event.preventDefault(); event.returnValue = ""; }
    };
    const interval = setInterval(retry, 30000);
    window.addEventListener("online", retry);
    window.addEventListener("kavero:session-recovered", retry);
    window.addEventListener("beforeunload", warn);
    return () => {
      clearInterval(interval);
      window.removeEventListener("online", retry);
      window.removeEventListener("kavero:session-recovered", retry);
      window.removeEventListener("beforeunload", warn);
    };
  }, []);

  const loadDesign = useCallback(async (id: string, options?: { serverOnly?: boolean; recoverWriterId?: string }) => {
    resetWorkspace();
    requestedDesignRef.current = id;
    const workspace = workspaceRef.current;
    try {
      const d = await repository.getDesign(id);
      if (workspaceRef.current !== workspace) return;
      if (options?.serverOnly) {
        await archiveCanvasDraftsForDesign(id, ownerId, draftScope?.writerId).catch(() =>
          setStorageError("The server version loaded, but local recovery could not be updated."));
      }
      let recovered = false;
      let mismatched = false;
      let recoverySize: { width: number; height: number } | undefined;
      const restored = await Promise.all(d.pages.map(async (page) => {
        if (options?.serverOnly) return page;
        const draft = await getCanvasDraft(d.id, page.id, ownerId,
          options?.recoverWriterId ?? draftScope?.writerId,
          options?.recoverWriterId ? undefined : draftScope?.previousWriterId).catch(() => {
          setStorageError("Local recovery storage is unavailable. Keep this tab open until your changes are saved.");
          return undefined;
        });
        if (!draft?.dirty) return page;
        if (ownerId && draftScope && draft.writerId !== draftScope.writerId) {
          await saveCanvasDraft({ ...draft, ownerId, writerId: draftScope.writerId }).catch(() =>
            setStorageError("Your recovered copy could not be saved locally. Download a recovery copy."));
        }
        recovered = true;
        mismatched ||= draft.baseUpdatedAt !== page.updated_at || draft.baseDesignUpdatedAt !== d.updated_at;
        recoverySize ??= { width: draft.width, height: draft.height };
        return { ...page, canvas_json: draft.canvasJson, updated_at: draft.baseUpdatedAt };
      }));
      if (workspaceRef.current !== workspace) return;
      if (!recovered && !options?.serverOnly) {
        const candidates = await getRecoverableCanvasDrafts(id, ownerId).catch(() => {
          setStorageError("Local recovery storage is unavailable. Keep this tab open until your changes are saved.");
          return [];
        });
        if (workspaceRef.current !== workspace) return;
        const writers = new Map<string, number>();
        for (const draft of candidates) {
          const serverPage = d.pages.find(page => page.id === draft.pageId);
          if (!serverPage || draft.writerId === draftScope?.writerId) continue;
          if (draft.canvasJson === serverPage.canvas_json && draft.width === d.width && draft.height === d.height) continue;
          writers.set(draft.writerId, Math.max(writers.get(draft.writerId) ?? 0, draft.updatedAt));
        }
        setRecoverableDrafts([...writers].map(([writerId, updatedAt]) => ({ writerId, updatedAt })).sort((a, b) => b.updatedAt - a.updatedAt));
      }
      designRef.current = d;
      savedPageJsonRef.current = new Map(d.pages.map((page) => [page.id, page.canvas_json]));
      setActiveDesign({ ...d, ...recoverySize });
      activeIdRef.current = d.id;
      pagesRef.current = restored;
      setPages(restored);
      setActivePageId(restored[0]?.id ?? null);
      // A recovered page may already have reached the server before its
      // design activity/mirror acknowledgement failed.
      needsDesignTouchRef.current = recovered;
      setDirty(recovered);
      if (mismatched) flagConflict();
    } catch (e) {
      if (workspaceRef.current === workspace) reportError(e instanceof Error ? e.message : "Unable to load design.");
    }
  }, [repository, ownerId, draftScope, resetWorkspace, reportError, setDirty, flagConflict]);
  reloadRef.current = loadDesign;

  const create = useCallback(async (template?: Template): Promise<string | undefined> => {
    const workspace = workspaceRef.current;
    // A ref closes the gap between two clicks before React renders again.
    if (!enabled || pendingCreateRef.current === workspace) return;
    pendingCreateRef.current = workspace;
    clearError();
    try {
      const design = await repository.createDesign(template ? {
        name: template.name, canvas_json: template.canvas_json, width: template.width, height: template.height,
      } : { name: "Untitled Design", canvas_json: "{}" });
      if (workspaceRef.current !== workspace) return;
      if (!design?.id) throw new Error("Missing design ID");
      if (!template) {
        resetWorkspace();
        designRef.current = design;
        setActiveDesign(design);
        activeIdRef.current = design.id;
      }
      setDesigns(prev => [toDesignSummary(design), ...prev.filter(row => row.id !== design.id)]);
      return design.id;
    } catch (error) {
      if (workspaceRef.current !== workspace) return;
      const status = error instanceof Error && "status" in error ? error.status : undefined;
      const rejected = typeof status === "number" && status >= 400 && status < 500 && status !== 408;
      if (error instanceof Error && (rejected || ("rejectedBeforeWrite" in error && error.rejectedBeforeWrite === true))) {
        reportError(error.message);
        return;
      }
      // A missing response can follow a committed insert. Only repeat the read.
      const refreshed = await loadDesignPage(true, true);
      if (workspaceRef.current !== workspace) return;
      const reason = error instanceof Error && typeof status === "number" ? error.message + " " : "";
      reportError(reason + (refreshed
        ? "Creation was not confirmed. Check your recent designs before trying again."
        : "Creation was not confirmed and the list could not refresh. Reload and check your designs before trying again."));
    } finally {
      if (pendingCreateRef.current === workspace) pendingCreateRef.current = null;
    }
  }, [enabled, repository, clearError, resetWorkspace, loadDesignPage, reportError]);

  const createDesign = useCallback(() => create(), [create]);
  const createFromTemplate = useCallback((template: Template) => create(template), [create]);

  const deleteDesign = useCallback(async (id: string) => {
    const workspace = workspaceRef.current;
    try {
      await repository.deleteDesign(id);
      await deleteCanvasDraftsForDesign(id, ownerId).catch(() => setStorageError("Deleted design, but local recovery cleanup failed."));
      if (workspaceRef.current !== workspace) return;
      setDesigns((prev) => prev.filter((d) => d.id !== id));
      if (activeIdRef.current === id) resetWorkspace();
    } catch (e) { if (workspaceRef.current === workspace) reportError(e instanceof Error ? e.message : "Unable to delete design."); }
  }, [repository, ownerId, resetWorkspace, reportError]);

  const renameDesign = useCallback(async (id: string, name: string) => {
    const workspace = workspaceRef.current;
    try {
      if (activeIdRef.current === id && !(await saveSnapshot())) return;
      if (workspaceRef.current !== workspace) return;
      const current = designs.find((d) => d.id === id);
      const previous = id === activeIdRef.current ? designRef.current?.updated_at : current?.updated_at;
      const updated = await repository.updateDesign(id, {
        name, expected_updated_at: previous,
      });
      if (workspaceRef.current !== workspace) return;
      setDesigns((prev) => [toDesignSummary(updated), ...prev.filter((d) => d.id !== id)]);
      if (activeIdRef.current === id) {
        designRef.current = updated;
        setActiveDesign((active) => active ? { ...active, name: updated.name, updated_at: updated.updated_at } : active);
        if (previous) await advanceCanvasDraftDesignVersion(id, ownerId, previous, updated.updated_at, draftScope?.writerId);
      }
    } catch (e) { if (workspaceRef.current === workspace) reportError(e instanceof Error ? e.message : "Unable to rename design."); }
  }, [repository, designs, reportError, saveSnapshot, ownerId, draftScope]);

  const changePages = useCallback(async (operation: (designId: string) => Promise<Page | void>) => {
    if (!activeIdRef.current || operationRef.current || conflictRef.current) return;
    const workspace = workspaceRef.current;
    const id = activeIdRef.current;
    const isCurrent = () => workspaceRef.current === workspace && activeIdRef.current === id;
    operationRef.current = true;
    try {
      // Reloading page lists must never replace edits which have not been saved.
      if (!(await saveSnapshot()) || !isCurrent()) return;
      const before = new Map(pagesRef.current.map((p) => [p.id, p]));
      const page = await operation(id);
      if (!isCurrent()) return;
      const d = await repository.getDesign(id);
      if (!isCurrent()) return;
      savedPageJsonRef.current = new Map(d.pages.map((p) => [p.id, p.canvas_json]));
      // Merge page membership without discarding edits made during the request.
      const existing = new Map(pagesRef.current.map((p) => [p.id, p]));
      const next = d.pages.map((p) => {
        const local = existing.get(p.id);
        if (!local) return p;
        const unchangedOnServer = before.get(p.id)?.canvas_json === p.canvas_json;
        return {
          ...p, ...local, sort_order: p.sort_order,
          updated_at: unchangedOnServer ? p.updated_at : local.updated_at,
        };
      });
      pagesRef.current = next;
      setPages(next);
      if (page) setActivePageId(page.id);
      else if (!next.some((p) => p.id === activePageIdRef.current)) setActivePageId(next[0]?.id ?? null);
      // Keep list recency and the first-page mirror current without a database
      // trigger silently invalidating the optimistic parent revision.
      needsDesignTouchRef.current = true;
      setDirty(true);
      await saveSnapshot();
    } catch (e) {
      if (isCurrent()) reportError(e instanceof Error ? e.message : "Unable to change pages.");
    } finally { operationRef.current = false; }
  }, [repository, saveSnapshot, reportError]);

  const addPage = useCallback(async (afterPageId?: string) => {
    await changePages((id) => repository.createPage(id, {
      ...(afterPageId ? { after_sort_order: pagesRef.current.find((p) => p.id === afterPageId)?.sort_order } : {}),
    }));
  }, [changePages, repository]);
  const duplicatePage = useCallback(async (pageId: string) => {
    await changePages(() => {
      const mounted = getCanvasJSONForPage(pageId);
      return repository.duplicatePage(pageId, {
        canvas_json: mounted && mounted !== "{}" ? mounted : pagesRef.current.find((p) => p.id === pageId)?.canvas_json,
      });
    });
  }, [changePages, repository, getCanvasJSONForPage]);
  const deletePage = useCallback(async (pageId: string) => {
    await changePages(async () => { await repository.deletePage(pageId); });
  }, [changePages, repository]);
  const renamePage = useCallback(async (pageId: string, title: string) => {
    await changePages(async () => {
      const page = pagesRef.current.find((p) => p.id === pageId);
      const updated = await repository.updatePage(pageId, { title, expected_updated_at: page?.updated_at });
      const next = pagesRef.current.map((p) => p.id === pageId ? { ...p, title: updated.title, updated_at: updated.updated_at } : p);
      pagesRef.current = next;
      setPages(next);
    });
  }, [changePages, repository]);
  const switchToPage = useCallback((id: string) => setActivePageId(id), []);
  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    const workspace = workspaceRef.current;
    saveTimerRef.current = setTimeout(() => {
      if (workspaceRef.current === workspace) void latestSaveRef.current();
    }, CLOUD_SAVE_DEBOUNCE_MS);
  }, []);
  const getDraftVersion = useCallback((pageId: string) => {
    const page = pagesRef.current.find((p) => p.id === pageId);
    if (!page || !designRef.current) return undefined;
    return { baseUpdatedAt: page.updated_at, baseDesignUpdatedAt: designRef.current.updated_at };
  }, []);

  return {
    designs, nextDesignCursor, loadingMoreDesigns, loadMoreDesigns, refreshDesigns, templates, activeDesign, setActiveDesign, activeIdRef, loading, saving, error, clearError,
    createDesign, createFromTemplate, loadDesign, saveDesign, trySaveDesign: saveSnapshot, deleteDesign, renameDesign, scheduleSave,
    updatePageDraft, pages, activePageId, activePage: pages.find((p) => p.id === activePageId) ?? null,
    addPage, duplicatePage, deletePage, renamePage, switchToPage,
    unsynced, conflict, storageError, setStorageError, getDraftVersion, recoverableDrafts,
  };
}
