// Structural safety bound, shared by editor preflight and API validation.
// Keep PostgreSQL constraints aligned via the canvas capacity migration.
export const CANVAS_JSON_MAX_BYTES = 2 * 1024 * 1024;
export const CANVAS_CAPACITY_MESSAGE = "This page exceeds the 2 MiB safety limit. Download a recovery copy, then reduce its content and retry saving.";
export function canvasExceedsCapacity(value: string) {
  return new TextEncoder().encode(value).byteLength > CANVAS_JSON_MAX_BYTES;
}
