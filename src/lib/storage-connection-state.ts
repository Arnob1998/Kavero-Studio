import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { storageReturnPath, type StorageResultReason } from "@/modules/storage/connection";

const schema = z.object({ nonce: z.string().uuid(), owner: z.string().uuid(), provider: z.literal("google-drive"), next: z.string(), issuedAt: z.number().int() });
export const storageStateLifetimeSeconds = 600;
export function storageStateCookieName() { return process.env.NODE_ENV === "production" ? "__Host-kavero_storage_state" : "kavero_storage_state"; }
export class StorageConnectionStateError extends Error {
  constructor(public reason: StorageResultReason = "expired", public next = "/settings/storage") { super("Storage connection request is no longer valid"); }
}
function signature(encoded: string) {
  const secret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
  if (!secret) throw Error("Storage authorization configuration is unavailable");
  return createHmac("sha256", secret).update("storage-state:v1:" + encoded).digest("base64url");
}
export function createStorageConnectionState(owner: string, next?: string, now = Date.now()) {
  const state = schema.parse({ nonce: crypto.randomUUID(), owner, provider: "google-drive", next: storageReturnPath(next), issuedAt: now });
  const encoded = Buffer.from(JSON.stringify(state)).toString("base64url");
  return { nonce: state.nonce, cookie: encoded + "." + signature(encoded) };
}
export function readStorageConnectionState(cookie: string | undefined, nonce: string | null, now = Date.now()) {
  if (!cookie || cookie.length > 4096 || !nonce) throw new StorageConnectionStateError();
  const [encoded, supplied, extra] = cookie.split(".");
  if (!encoded || !supplied || !/^[A-Za-z0-9_-]{43}$/.test(supplied) || extra) throw new StorageConnectionStateError();
  const expected = signature(encoded);
  if (supplied.length !== expected.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) throw new StorageConnectionStateError();
  let state: z.infer<typeof schema>;
  try { state = schema.parse(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))); } catch { throw new StorageConnectionStateError(); }
  const next = storageReturnPath(state.next);
  if (state.nonce !== nonce || now - state.issuedAt > storageStateLifetimeSeconds * 1000 || state.issuedAt > now + 60_000) throw new StorageConnectionStateError("expired", next);
  return { ...state, next };
}
