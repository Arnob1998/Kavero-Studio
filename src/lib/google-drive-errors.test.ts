import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchGoogleDrive, GoogleDriveApiError, googleDriveResponseError, googleDriveFailure, isGoogleDriveReconnectError } from "./google-drive-errors";

function failure(status: number, reason: string, headers?: HeadersInit) {
  return Response.json({ error: { status: "PERMISSION_DENIED", errors: [{ reason }], message: "Provider detail" } }, { status, headers });
}

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Drive error classification", () => {
  it.each([
    [401, "authError", true, 409], [403, "storageQuotaExceeded", false, 507],
    [403, "userRateLimitExceeded", false, 429], [403, "rateLimitExceeded", false, 429],
    [403, "insufficientFilePermissions", false, 403], [403, "appNotAuthorizedToFile", false, 403],
    [403, "domainPolicy", false, 403], [403, "dailyLimitExceeded", false, 503],
    [403, "unknown", false, 403], [429, "unknown", false, 429], [503, "backendError", false, 503],
    [404, "notFound", false, 404],
  ])("classifies HTTP %s / %s without disabling healthy authorization", async (status, reason, reconnect, expectedStatus) => {
    const error = await googleDriveResponseError(failure(status, reason), "fallback");
    expect(error.reasons).toContain(reason);
    expect(isGoogleDriveReconnectError(error)).toBe(reconnect);
    expect(googleDriveFailure(error, "fallback").status).toBe(expectedStatus);
  });
  it("recognizes OAuth revocation independently of HTTP status", () => {
    expect(isGoogleDriveReconnectError(new GoogleDriveApiError("revoked", 400, "invalid_grant"))).toBe(true);
    expect(isGoogleDriveReconnectError(new GoogleDriveApiError("expired", 403, "UNAUTHENTICATED"))).toBe(true);
    expect(isGoogleDriveReconnectError(new Error("database unavailable"))).toBe(false);
  });
  it("handles non-JSON provider errors and does not expose raw provider messages", async () => {
    const error = await googleDriveResponseError(new Response("internal upstream detail", { status: 502 }), "fallback");
    expect(error.message).toBe("fallback");
    expect(googleDriveFailure(error, "fallback").message).not.toContain("internal upstream");
  });
  it("keeps nested reasons even with a generic status or a preceding unrelated reason", async () => {
    const error = await googleDriveResponseError(Response.json({ error: { status: "PERMISSION_DENIED", errors: [{ reason: "unknown" }, { reason: "storageQuotaExceeded" }] } }, { status: 403 }), "fallback");
    expect(googleDriveFailure(error, "fallback")).toMatchObject({ status: 507, message: expect.stringContaining("storage is full") });
  });
});

describe("bounded Drive requests", () => {
  it("retries throttled reads, then returns the untouched successful media body", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(failure(403, "userRateLimitExceeded")).mockResolvedValueOnce(new Response("pixels"));
    const pending = fetchGoogleDrive("https://drive.test/file", { headers: { Authorization: "Bearer private" } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await (await pending).text()).toBe("pixels");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith("https://drive.test/file", expect.objectContaining({ headers: { Authorization: "Bearer private" } }));
  });
  it("stops at three total attempts and preserves the final error response", async () => {
    vi.mocked(fetch).mockImplementation(async () => failure(503, "backendError"));
    const pending = fetchGoogleDrive("https://drive.test/file");
    await vi.advanceTimersByTimeAsync(3000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect((await response.json()).error.errors[0].reason).toBe("backendError");
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it.each(["POST", "PATCH"])("never replays %s even after a transient HTTP error", async method => {
    vi.mocked(fetch).mockResolvedValueOnce(failure(503, "backendError"));
    expect((await fetchGoogleDrive("https://drive.test/file", { method })).status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each(["storageQuotaExceeded", "insufficientFilePermissions", "dailyLimitExceeded"])("does not retry permanent 403 reason %s", async reason => {
    vi.mocked(fetch).mockResolvedValueOnce(failure(403, reason));
    expect((await fetchGoogleDrive("https://drive.test/file")).status).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("respects Retry-After and returns long delays without retrying early", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(failure(429, "rateLimitExceeded", { "Retry-After": "2" })).mockResolvedValueOnce(new Response("ok"));
    const pending = fetchGoogleDrive("https://drive.test/file");
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).status).toBe(200);
    vi.mocked(fetch).mockClear().mockResolvedValueOnce(failure(429, "rateLimitExceeded", { "Retry-After": "60" }));
    expect((await fetchGoogleDrive("https://drive.test/file")).status).toBe(429);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("retries a safe delete whose first response was lost, accepting a subsequent 404", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("network failure")).mockResolvedValueOnce(new Response(null, { status: 404 }));
    const pending = fetchGoogleDrive("https://drive.test/file", { method: "DELETE" });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).status).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("does not replay an upload whose outcome is unknown", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("network failure"));
    await expect(fetchGoogleDrive("https://drive.test/file", { method: "POST" })).rejects.toThrow("network failure");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("cancels backoff promptly and does not start another attempt", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(failure(503, "backendError"));
    const controller = new AbortController();
    const pending = fetchGoogleDrive("https://drive.test/file", { signal: controller.signal });
    const rejected = expect(pending).rejects.toThrow("stop");
    await vi.advanceTimersByTimeAsync(0);
    controller.abort(new Error("stop"));
    await rejected;
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
