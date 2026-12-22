import { expect, it } from "vitest";
import { storageConnectionPhase, storageConnectionSchema, storageConnectUrl, storageReturnPath } from "./connection";
it("encodes return paths and rejects API destinations and connection-result loops", () => {
  expect(storageConnectUrl("/canvas?design=one")).toBe("/api/google-drive/connect?next=%2Fcanvas%3Fdesign%3Done");
  expect(storageReturnPath("/api/google-drive/connect")).toBe("/settings/storage"); expect(storageReturnPath("/settings/storage/connection-result?status=error")).toBe("/settings/storage");
});
it("does not call a missing folder connected and rejects inconsistent server payloads", () => {
  const status = { connected: true, usage: { used: 0 }, connection: { folderId: "folder", folderName: "Kavero", googleEmail: null, folderStatus: "missing" } };
  expect(storageConnectionPhase(storageConnectionSchema.parse(status))).toBe("missing-folder");
  expect(storageConnectionSchema.safeParse({ ...status, connection: null }).success).toBe(false);
});
