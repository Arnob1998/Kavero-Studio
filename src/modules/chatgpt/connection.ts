import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { account, digest, random, update, type Model, type Session } from "./store";

const issuer = "https://auth.openai.com";
export const resource = "https://api.openai.com/v1";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"));
const permission = "chatgpt.tokens.use.direct";
export const callback = (origin: string) => origin.replace("localhost", "127.0.0.1") + "/api/chatgpt/callback";

export class PlanError extends Error {}
const reconnect = () => new PlanError("Reconnect ChatGPT in Model Hub to use your plan.");
export const noAccess = () => new PlanError("ChatGPT plan access is unavailable. Check your account and usage limits in ChatGPT.");

export async function begin(owner: string, origin: string, binding: string, different = false) {
  return update(owner, async (record, host) => {
    if (record.session) throw new PlanError("Disconnect the current ChatGPT account first.");
    const client = different ? undefined : record.registration?.client;
    const state = (origin.includes("localhost") ? "l" : "i") + random();
    const nonce = random(), verifier = random();
    record.pending = { state, nonce, verifier, binding: digest(binding), origin, expires: Date.now() + 600000, client };
    const url = new URL(issuer + "/api/accounts/authorize");
    url.search = new URLSearchParams({
      client_id: client ?? "dynamic_agent_client",
      ...(!client && { agent_name_hint: "Kavero Studio" }),
      ext_agent_host_id: host, response_type: "code", redirect_uri: callback(origin),
      scope: "openid profile email offline_access resource.invoke " + permission,
      resource, state, nonce, code_challenge_method: "S256", code_challenge: digest(verifier),
    }).toString();
    return url;
  });
}

const tokens = z.object({
  access_token: z.string().min(1), expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(), scope: z.string().optional(), id_token: z.string().optional(),
});

function oauth(path: "token" | "revoke", data: Record<string, string>) {
  return fetch(issuer + "/api/accounts/oauth/" + path, {
    method: "POST", body: new URLSearchParams(data), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
  });
}

async function identity(token: string, client: string) {
  const { payload } = await jwtVerify(token, keys, {
    issuer, audience: client, algorithms: ["RS256"], requiredClaims: ["exp", "sub", "iat"],
  });
  if (!payload.sub || (payload.azp && payload.azp !== client)) throw reconnect();
  return payload;
}

export type Reply = { state: string; code: string; client: string; expires: number; origin: string };

export async function finish(owner: string, reply: Reply, binding: string) {
  const result = await update(owner, async (record) => {
    const attempt = record.pending;
    if (!attempt || reply.state !== attempt.state || reply.origin !== attempt.origin
      || digest(binding) !== attempt.binding || Math.min(reply.expires, attempt.expires) <= Date.now()) throw reconnect();
    delete record.pending;
    if (!reply.code) return "cancelled";
    const client = reply.client || attempt.client;
    if (!client || client === "dynamic_agent_client" || (attempt.client && client !== attempt.client)) return "failed";
    try {
      const response = await oauth("token", {
        grant_type: "authorization_code", client_id: client, code: reply.code,
        redirect_uri: callback(attempt.origin), resource, code_verifier: attempt.verifier,
      });
      if (!response.ok) return "failed";
      const token = tokens.parse(await response.json());
      if (!token.id_token || !token.refresh_token || !token.scope?.split(" ").includes(permission)) return "failed";
      const profile = await identity(token.id_token, client);
      if (profile.nonce !== attempt.nonce || (attempt.client && record.registration?.subject !== profile.sub)) return "failed";
      record.registration = { client, subject: profile.sub! };
      record.session = {
        id: random(), email: typeof profile.email === "string" ? profile.email : "ChatGPT account",
        access: token.access_token, refresh: token.refresh_token, idToken: token.id_token,
        expires: Date.now() + token.expires_in * 1000, models: [],
      };
      return "connected";
    } catch { return "failed"; }
  });
  if (result === "connected") {
    try { await syncModels(owner); } catch { return "models-unavailable"; }
  }
  return result;
}

export async function current(owner: string, id: string): Promise<Session> {
  const saved = (await account(owner)).session;
  if (!saved || saved.id !== id) throw reconnect();
  if (saved.expires > Date.now() + 90000) return saved;
  const fresh = await update(owner, async (record) => {
    const { session, registration } = record;
    if (!session || session.id !== id || !registration) return;
    if (session.expires > Date.now() + 90000) return session;
    const response = await oauth("token", {
      grant_type: "refresh_token", client_id: registration.client, resource, refresh_token: session.refresh,
    });
    if (!response.ok) {
      if (response.status >= 500 || response.status === 429) throw noAccess();
      delete record.session;
      return;
    }
    const next = tokens.parse(await response.json());
    if (next.scope !== undefined && !next.scope.split(" ").includes(permission)) {
      delete record.session;
      return;
    }
    if (next.id_token) {
      const profile = await identity(next.id_token, registration.client);
      if (profile.sub !== registration.subject) { delete record.session; return; }
      session.idToken = next.id_token;
    }
    session.access = next.access_token;
    session.refresh = next.refresh_token ?? session.refresh;
    session.expires = Date.now() + next.expires_in * 1000;
    return session;
  });
  if (!fresh) throw reconnect();
  return fresh;
}

export async function syncModels(owner: string) {
  const saved = (await account(owner)).session;
  if (!saved) throw reconnect();
  const session = await current(owner, saved.id);
  const response = await fetch(resource + "/models", {
    headers: { Authorization: "Bearer " + session.access }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw noAccess();
  const { models } = z.object({ models: z.array(z.object({
    visibility: z.string().optional(), slug: z.string(), display_name: z.string().nullish(),
  })) }).parse(await response.json());
  const visible = new Map<string, Model>();
  for (const item of models) {
    if (item.visibility === "list" && /^[\w.-]{1,120}$/.test(item.slug)) {
      visible.set(item.slug, { slug: item.slug, name: item.display_name?.trim() || item.slug });
    }
  }
  await update(owner, async (record) => {
    if (record.session?.id !== session.id) throw reconnect();
    record.session.models = [...visible.values()];
  });
}

export async function disconnect(owner: string, id: string) {
  const previous = await update(owner, async (record) => {
    if (!record.session || record.session.id !== id || !record.registration) throw reconnect();
    const data = { client_id: record.registration.client, token: record.session.refresh, token_type_hint: "refresh_token" };
    delete record.session;
    delete record.pending;
    return data;
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 500));
    const response = await oauth("revoke", previous).catch(() => null);
    if (response?.status === 200) return true;
    if (response && response.status < 500 && response.status !== 429) break;
  }
  return false;
}
