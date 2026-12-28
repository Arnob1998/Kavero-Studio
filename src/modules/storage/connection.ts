import { z } from "zod";
import { getSafeAuthRedirectPath } from "@/lib/auth/redirect";
export const storageResultReasons = ["error", "cancelled", "expired", "account-changed", "sign-in", "not-found"] as const;
export type StorageResultReason = (typeof storageResultReasons)[number];
export type StorageConnectionPhase = "checking" | "disconnected" | "connected" | "reconnect" | "missing-folder" | "unavailable" | "managed";
export type StorageNotice = { kind: "error" | "information" | "success"; title: string; text: string } | null;
export function storageReturnPath(value?: string | null) {
  const path = getSafeAuthRedirectPath(value || "/settings/storage");
  return path.startsWith("/api/") || path.startsWith("/canvas/api/") || path.startsWith("/settings/storage/connection-result") ? "/settings/storage" : path;
}
export function storageConnectUrl(next?: string) { return "/api/google-drive/connect?" + new URLSearchParams({ next: storageReturnPath(next) }); }
export function storageResultUrl(reason: StorageResultReason, next?: string) { return "/settings/storage/connection-result?" + new URLSearchParams({ status: reason, next: storageReturnPath(next) }); }
export function storageSettingsUrl(next?: string) {
  const safe = storageReturnPath(next);
  return safe === "/settings/storage" ? safe : "/settings/storage?" + new URLSearchParams({ next: safe });
}
export const storageConnectionSchema = z.object({
  connected: z.boolean(), reconnectRequired: z.boolean().optional(), usage: z.object({ used: z.number().int().nonnegative() }),
  connection: z.object({ googleEmail: z.string().nullable(), folderId: z.string().min(1), folderName: z.string().min(1), folderStatus: z.string().optional(), status: z.string().optional(), scope: z.string().optional(), connectedAt: z.string().optional(), updatedAt: z.string().optional() }).nullable(),
}).refine(value => !value.connected || value.connection !== null, "Connected storage requires a connection");
export type StorageConnectionStatus = z.infer<typeof storageConnectionSchema>;
type ConnectionState = {
  connected: boolean;
  reconnectRequired?: boolean;
  connection?: { folderStatus?: string | null } | null;
};

export function storageConnectionPhase(status: ConnectionState | null): StorageConnectionPhase {
  if (!status) return "unavailable";
  if (status.reconnectRequired) return "reconnect";
  if (status.connection?.folderStatus === "missing") return "missing-folder";
  return status.connected ? "connected" : "disconnected";
}

export type StorageAction = "connect" | "reconnect";

export function storageConnectionAction(status: ConnectionState | null, managed = false): StorageAction | undefined {
  const phase = storageConnectionPhase(status);
  if (phase === "reconnect" || phase === "missing-folder") return "reconnect";
  if (phase === "disconnected" && !managed) return "connect";
}

export function galleryStorageAction(history: {
  storageError: boolean;
  connection: { status: string; folder_status: string | null } | null;
}, managed: boolean) {
  if (history.storageError) return;
  const drive = history.connection;
  return storageConnectionAction({
    connected: drive?.status === "active",
    reconnectRequired: drive?.status === "reconnect_required",
    connection: drive && { folderStatus: drive.folder_status },
  }, managed);
}
