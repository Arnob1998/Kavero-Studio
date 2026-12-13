import { readLibrary, invalidateLibrary } from "@/modules/shared/library-query-cache";
import { api } from "@/modules/canvas/persistence/editor-api";
import type { Design, DesignSummary, DesignWithPages, Page, Template } from "@/modules/canvas/types/editor-types";

const DESIGN_API_BASE = "/canvas/api/designs";

export interface CanvasSaveReceipt {
  id: string;
  updated_at: string;
}

export interface CreateDesignInput {
  name: string;
  canvas_json: string;
  width?: number;
  height?: number;
}

export interface UpdateDesignInput {
  touch?: boolean;
  expected_updated_at?: string;
  name?: string;
  canvas_json?: string;
  width?: number;
  height?: number;
}

export interface CreatePageInput {
  after_sort_order?: number;
}

export interface UpdatePageInput {
  expected_updated_at?: string;
  canvas_json?: string;
  title?: string;
}

export interface DesignListPage { designs: DesignSummary[]; nextCursor: string | null }
export function listDesigns(ownerId?: string, cursor?: string) {
  return readLibrary(ownerId, "designs", [cursor ?? null], signal => request<DesignListPage>("GET", cursor ? `${DESIGN_API_BASE}?cursor=${encodeURIComponent(cursor)}` : DESIGN_API_BASE, undefined, ownerId, signal));
}

export function listTemplates(ownerId?: string) {
  return readLibrary(ownerId, "templates", [], signal => request<Template[]>("GET", "/api/templates", undefined, ownerId, signal));
}

export function createDesign(input: CreateDesignInput, ownerId?: string) {
  return request<Design>("POST", DESIGN_API_BASE, input, ownerId);
}

export function getDesign(designId: string, ownerId?: string) {
  return request<DesignWithPages>("GET", `${DESIGN_API_BASE}/${designId}`, undefined, ownerId);
}

export function updateDesign(designId: string, input: UpdateDesignInput, ownerId?: string) {
  return request<Design>("PUT", `${DESIGN_API_BASE}/${designId}`, input, ownerId);
}

export function deleteDesign(designId: string, ownerId?: string) {
  return request<{ ok: boolean }>("DELETE", `${DESIGN_API_BASE}/${designId}`, undefined, ownerId);
}

export function createPage(designId: string, input: CreatePageInput, ownerId?: string) {
  return request<Page>("POST", `${DESIGN_API_BASE}/${designId}/pages`, input, ownerId);
}

export function updatePage(pageId: string, input: UpdatePageInput, ownerId?: string) {
  return request<Page>("PUT", `/api/pages/${pageId}`, input, ownerId);
}

export function savePageChanges(pageId: string, input: UpdatePageInput & { expected_updated_at: string }, ownerId?: string) {
  return request<CanvasSaveReceipt>("PUT", `/api/pages/${pageId}`, { ...input, return_receipt: true }, ownerId);
}

export function saveDesignChanges(designId: string, input: UpdateDesignInput & { expected_updated_at: string }, ownerId?: string) {
  return request<CanvasSaveReceipt>("PUT", `${DESIGN_API_BASE}/${designId}`, { ...input, return_receipt: true }, ownerId);
}

export function deletePage(pageId: string, ownerId?: string) {
  return request<{ ok: boolean }>("DELETE", `/api/pages/${pageId}`, undefined, ownerId);
}

export function duplicatePage(pageId: string, ownerId?: string, input: { canvas_json?: string } = {}) {
  return request<Page>("POST", `/api/pages/${pageId}/duplicate`, input, ownerId);
}

async function request<T>(method: string, path: string, body: unknown, ownerId?: string, signal?: AbortSignal) {
  const result = signal ? api<T>(method, path, body, ownerId, signal) : ownerId ? api<T>(method, path, body, ownerId)
    : body === undefined ? api<T>(method, path) : api<T>(method, path, body);
  const data = await result;
  if (method !== "GET") invalidateLibrary(ownerId, "designs");
  return data;
}

export function forOwner(ownerId?: string) {
  return {
    listDesigns: (cursor?: string) => listDesigns(ownerId, cursor),
    listTemplates: () => listTemplates(ownerId),
    refreshDesigns: () => { invalidateLibrary(ownerId, "designs"); return listDesigns(ownerId); },
    createDesign: (input: CreateDesignInput) => createDesign(input, ownerId),
    getDesign: (id: string) => getDesign(id, ownerId),
    updateDesign: (id: string, input: UpdateDesignInput) => updateDesign(id, input, ownerId),
    saveDesignChanges: (id: string, input: UpdateDesignInput & { expected_updated_at: string }) => saveDesignChanges(id, input, ownerId),
    deleteDesign: (id: string) => deleteDesign(id, ownerId),
    createPage: (id: string, input: CreatePageInput) => createPage(id, input, ownerId),
    updatePage: (id: string, input: UpdatePageInput) => updatePage(id, input, ownerId),
    savePageChanges: (id: string, input: UpdatePageInput & { expected_updated_at: string }) => savePageChanges(id, input, ownerId),
    deletePage: (id: string) => deletePage(id, ownerId),
    duplicatePage: (id: string, input?: { canvas_json?: string }) => duplicatePage(id, ownerId, input),
  };
}
