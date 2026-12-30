import { storageConnectUrl } from "@/modules/storage/connection";
export async function startStorageConnection(next: string): Promise<{ url: string } | { reason: "sign-in" | "error" }> {
  const response = await fetch(storageConnectUrl(next), { method: "POST", headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return { reason: response.status === 401 ? "sign-in" : "error" };
  const payload = await response.json(), authorization = new URL(payload.authorizationUrl);
  if (authorization.origin !== "https://accounts.google.com" || authorization.pathname !== "/o/oauth2/v2/auth") throw Error("Invalid authorization destination");
  return { url: authorization.toString() };
}
