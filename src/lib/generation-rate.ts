// Optional per-process limit for a single self-hosted server. Count new
// generation requests only. Saving and recovering completed work stays available.
export function createGenerationLimiter(capacity = 10_000) {
  const windows = new Map<string, { end: number; count: number }>();
  return (owner: string, configured: string | undefined, now = Date.now()) => {
    if (!configured?.trim()) return null;
    const limit = Number(configured);
    const headers = { "Cache-Control": "private, no-store" };
    if (!Number.isSafeInteger(limit) || limit < 1) {
      return Response.json({ error: "Generation limit is misconfigured." }, { status: 503, headers });
    }
    // All windows use the same duration and are inserted in expiry order.
    for (const [id, entry] of windows) {
      if (entry.end > now) break;
      windows.delete(id);
    }
    const current = windows.get(owner);
    if (!current && windows.size < capacity) {
      windows.set(owner, { end: now + 60_000, count: 1 });
      return null;
    }
    if (current && current.count < limit) {
      current.count++;
      return null;
    }
    const seconds = current ? Math.max(1, Math.ceil((current.end - now) / 1000)) : 60;
    return Response.json({ error: "Generation request limit reached. Try again later." }, {
      status: 429, headers: { ...headers, "Retry-After": String(seconds) },
    });
  };
}

export const checkGenerationRate = createGenerationLimiter();
