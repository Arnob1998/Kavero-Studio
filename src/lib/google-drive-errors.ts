// Shared by Drive requests and their callers without depending on auth/database clients.
type GoogleErrorPayload = {
  error?: string | {
    message?: string;
    status?: string;
    errors?: Array<{ reason?: string }>;
  };
  error_description?: string;
};

export class GoogleDriveApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public reasons: string[] = []) {
    super(message);
    this.name = "GoogleDriveApiError";
  }
}

export function isGoogleDriveReconnectError(error: unknown) {
  return error instanceof GoogleDriveApiError && (
    error.status === 401 || error.code === "invalid_grant" || error.code === "UNAUTHENTICATED"
  );
}

function hasReason(error: GoogleDriveApiError, ...reasons: string[]) {
  return reasons.some(reason => error.code === reason || error.reasons.includes(reason));
}

export function isGoogleDriveTransientError(error: unknown) {
  return error instanceof GoogleDriveApiError && (
    error.status === 429 || [500, 502, 503, 504].includes(error.status) ||
    (error.status === 403 && hasReason(error, "rateLimitExceeded", "userRateLimitExceeded"))
  );
}

export async function googleDriveResponseError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null) as GoogleErrorPayload | null;
  const details = payload?.error;
  const reasons = typeof details === "object" && details !== null && Array.isArray(details.errors)
    ? details.errors.flatMap(item => typeof item?.reason === "string" ? [item.reason] : []) : [];
  return new GoogleDriveApiError(
    (typeof details === "string" ? payload?.error_description || details : details?.message) || fallback,
    response.status,
    typeof details === "string" ? details : details?.status || reasons[0],
    reasons,
  );
}

export function googleDriveFailure(error: unknown, fallback: string) {
  if (!(error instanceof GoogleDriveApiError)) return { message: fallback, status: 502 };
  if (isGoogleDriveReconnectError(error)) return { message: "Google Drive needs to be reconnected.", status: 409 };
  if (hasReason(error, "storageQuotaExceeded")) return {
    message: "Google Drive storage is full. Free up space in the connected account before saving again.", status: 507,
  };
  if (hasReason(error, "dailyLimitExceeded")) return {
    message: "The application's Google Drive API daily limit has been reached. Contact the instance administrator.", status: 503,
  };
  if (isGoogleDriveTransientError(error)) return {
    message: "Google Drive is temporarily busy. Try again shortly.", status: error.status === 429 || error.status === 403 ? 429 : 503,
  };
  if (error.status === 404) return {
    message: "This file or folder is missing or unavailable to the connected Google account. Check the account that originally saved it.", status: 404,
  };
  if (error.status === 403) return {
    message: "Google Drive denied access to this file or folder. Check its permissions and the connected Google account.", status: 403,
  };
  return { message: fallback, status: 502 };
}

// Only replay safe reads and idempotent deletes. Upload/folder POSTs can have
// committed even when their response was lost and must be reconciled separately.
export async function fetchGoogleDrive(url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const replayable = ["GET", "HEAD", "DELETE"].includes(method);
  const deadline = AbortSignal.timeout(30_000);
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  const request = { ...init, signal };
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    let response: Response;
    try {
      response = await fetch(url, request);
    } catch (error) {
      if (!replayable || attempt >= 2 || signal.aborted || !(error instanceof TypeError)) throw error;
      await waitForRetry(500 * 2 ** attempt + Math.random() * 250, signal);
      continue;
    }
    if (!replayable || attempt >= 2 || response.ok || response.status === 404) return response;
    const error = await googleDriveResponseError(response.clone(), "Google Drive request failed.");
    if (!isGoogleDriveTransientError(error)) return response;
    const retryAfter = response.headers.get("Retry-After");
    const serverDelay = retryAfter === null ? 0 : /^\d+(\.\d+)?$/.test(retryAfter)
      ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - Date.now());
    // A long server delay is returned to the caller rather than ignored or waited
    // out inside an interactive request.
    if (serverDelay > 5000) return response;
    const delay = Math.max(Number.isFinite(serverDelay) ? serverDelay : 0, 500 * 2 ** attempt + Math.random() * 250);
    await response.body?.cancel().catch(() => {});
    await waitForRetry(delay, signal);
  }
}

function waitForRetry(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, delay);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { signal.removeEventListener("abort", abort); abort(); }
  });
}
