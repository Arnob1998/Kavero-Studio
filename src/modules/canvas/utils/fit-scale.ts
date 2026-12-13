/** A collapsed or narrow viewport must never invert the canvas zoom. */
export function canvasFitScale(viewportWidth: number, canvasWidth: number): number {
  if (!Number.isFinite(viewportWidth) || !Number.isFinite(canvasWidth) || canvasWidth <= 0) return 0.05;
  return Math.max(0.05, Math.min((viewportWidth - 120) / canvasWidth, 1));
}
