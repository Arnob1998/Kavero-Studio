import type { DesignSummary } from "../types/editor-types";
export const designSummaryColumns = "id, name, width, height, thumbnail_url, created_at, updated_at";
export function toDesignSummary(design: DesignSummary): DesignSummary {
  return {
    id: design.id, name: design.name, width: design.width, height: design.height,
    thumbnail_url: design.thumbnail_url, created_at: design.created_at, updated_at: design.updated_at,
  };
}
