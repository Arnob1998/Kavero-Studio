import { canvasExceedsCapacity, CANVAS_CAPACITY_MESSAGE } from "@/lib/canvas/limits";

export class CanvasApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = "CanvasApiError";
  }
}

export async function api<T>(method: string, path: string, body?: unknown, ownerId?: string, signal?: AbortSignal): Promise<T> {
  if (body && typeof body === "object" && "canvas_json" in body && typeof body.canvas_json === "string" && canvasExceedsCapacity(body.canvas_json)) {
    throw new CanvasApiError(CANVAS_CAPACITY_MESSAGE, 413);
  }
  const opts: RequestInit = { method, headers: {}, ...(signal ? { signal } : {}) };
  if (ownerId) (opts.headers as Record<string, string>)["X-Kavero-Owner"] = ownerId;
  if (body) {
    (opts.headers as Record<string, string>)["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(path, opts);
  const data = await r.json();
  if (!r.ok) {
    const message =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : "Request failed";
    throw new CanvasApiError(message, r.status);
  }
  return data as T;
}
