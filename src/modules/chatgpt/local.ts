import { getDeploymentProfile } from "@/lib/deployment-profile";
import { account } from "./store";

export function localOrigin(request?: Request) {
  if (!request || getDeploymentProfile() !== "local-first") return null;
  const host = request.headers.get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host)) return null;
  if ((request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.slice(0, -1)) !== "http") return null;
  const origin = "http://" + host;
  if (request.method === "POST" && request.headers.get("origin") !== origin) return null;
  return origin;
}

export async function planStatus(request: Request | undefined, owner: string) {
  if (!localOrigin(request)) return undefined;
  try {
    const { session, registration } = await account(owner);
    return session ? { id: session.id, email: session.email, models: session.models } : { returning: Boolean(registration) };
  } catch { return { error: true }; }
}
