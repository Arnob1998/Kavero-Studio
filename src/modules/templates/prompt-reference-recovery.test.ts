import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { recoverPromptReference, reconcilePromptReferences } from "./prompt-reference-recovery";
import type { PromptReferenceFile } from "./prompt-reference-files";
import type { StoredObjectRef } from "@/modules/storage/storage-provider";
const mocks = vi.hoisted(() => ({ read: vi.fn(), drive: vi.fn() }));
vi.mock("./prompt-reference-storage", () => ({ readPromptReferenceObject: mocks.read }));
vi.mock("@/modules/storage/providers/google-drive/prompt-reference-storage", () => ({ verifyDrivePromptReference: mocks.drive }));
const bytes = new Uint8Array([1, 2, 3]);
const digest = createHash("sha256").update(bytes).digest("hex");
const id = "11111111-1111-4111-8111-111111111111";
function file(overrides: Partial<PromptReferenceFile> = {}): PromptReferenceFile {
  const name = `prompt-reference-${id}.png`;
  const key = `users/owner/prompt-reference/${name}`;
  const ref: StoredObjectRef = { providerId: "kavero-managed", kind: "managed", purpose: "prompt-reference", version: 1, status: "available", objectKey: key, path: key, bucket: "kavero-prompt-references", metadata: { name, contentType: "image/png", backendProviderId: "local-filesystem" } };
  return { id, user_id: "owner", name: "photo.png", mime_type: "image/png", size_bytes: 3, state: "uploading", storage_ref: null,
    created_at: new Date(Date.now() - 300_000).toISOString(), upload_context: { ref, sha256: digest }, ...overrides };
}
function database(initial = file()) {
  const files = new Map([[initial.id, initial]]);
  const writes: Array<Record<string, unknown>> = [];
  const limits: number[] = [];
  const controls: { beforePublish?: () => void; readError?: boolean; lostPublish?: boolean } = {};
  const from = vi.fn(() => {
    const filters: Array<(row: PromptReferenceFile) => boolean> = [];
    let payload: Record<string, unknown> | undefined;
    let limit = 100;
    const execute = (single = false) => {
      if (payload?.state === "available") controls.beforePublish?.();
      const matched = [...files.values()].filter(row => filters.every(test => test(row))).slice(0, limit);
      if (controls.readError) return { data: null, error: new Error("database unavailable") };
      const rows = matched.map(row => {
        if (!payload) return row;
        const next = { ...row, ...payload } as PromptReferenceFile;
        files.set(row.id, next);
        return next;
      });
      if (controls.lostPublish && payload?.state === "available") return { data: null, error: new Error("acknowledgement lost after commit") };
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const query: Record<string, unknown> = {};
    query.update = (value: Record<string, unknown>) => { payload = value; writes.push(value); return query; };
    query.select = () => query;
    query.eq = (key: string, expected: unknown) => { filters.push(row => (row as unknown as Record<string, unknown>)[key] === expected); return query; };
    query.is = query.eq;
    query.not = () => { filters.push(row => row.upload_context?.sha256 != null); return query; };
    query.lt = (_key: string, cutoff: string) => { filters.push(row => String(row.created_at) < cutoff); return query; };
    query.or = (expression: string) => { const cutoff = expression.split("lease_until.lt.")[1]; filters.push(row => !row.lease_until || row.lease_until < cutoff); return query; };
    query.order = () => query;
    query.limit = (count: number) => { limit = count; limits.push(count); return query; };
    query.maybeSingle = async () => execute(true);
    query.then = (resolve: (result: unknown) => void) => Promise.resolve(execute()).then(resolve);
    return query;
  });
  const rpc = vi.fn(async (_name: string, input: { p_owner: string; p_reference: string; p_token: string }) => {
    if (controls.readError) return { data: null, error: new Error("database unavailable") };
    const row = files.get(input.p_reference);
    if (!row || row.user_id !== input.p_owner || row.state !== "uploading" || row.storage_ref
      || (row.lease_until && row.lease_until >= new Date().toISOString())) return { data: null, error: null };
    const lease = { cleanup_token: input.p_token, lease_until: new Date(Date.now() + 120_000).toISOString() };
    writes.push(lease); files.set(row.id, { ...row, ...lease });
    return { data: row.id, error: null };
  });
  return { files, writes, controls, limits, admin: { from, rpc } as unknown as Parameters<typeof recoverPromptReference>[0] };
}
beforeEach(() => { vi.resetAllMocks(); mocks.read.mockImplementation(async () => bytes); mocks.drive.mockResolvedValue(true); });
describe("pending prompt journal recovery", () => {
  it("verifies managed bytes, restores the existing receipt and resets the cleanup grace period", async () => {
    const pending = file(); const db = database(pending);
    const recovered = await recoverPromptReference(db.admin, pending);
    expect(recovered?.state).toBe("available");
    expect(recovered?.storage_ref).toEqual(pending.upload_context?.ref);
    expect(db.writes).toHaveLength(2);
    expect(db.writes[1]).toMatchObject({ state: "available", cleanup_token: null, lease_until: null, unreferenced_at: expect.any(String) });
    expect(db.files.size).toBe(1);
  });
  it.each([new Uint8Array([9, 9, 9]), new Uint8Array([1, 2]), new Uint8Array([1, 2, 3, 4])])("retains a journal whose bytes fail digest or size verification", async actual => {
    const pending = file(); const db = database(pending); mocks.read.mockResolvedValueOnce(actual);
    expect(await recoverPromptReference(db.admin, pending)).toBeNull();
    expect(db.files.get(id)?.state).toBe("uploading");
    expect(db.writes).toHaveLength(1);
  });
  it("cancels a stream as soon as it exceeds the journaled size", async () => {
    const pending = file(); const db = database(pending);
    const cancel = vi.fn();
    mocks.read.mockResolvedValueOnce(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2, 3, 4])); }, cancel }));
    expect(await recoverPromptReference(db.admin, pending)).toBeNull();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(db.files.get(id)?.state).toBe("uploading");
  });
  it("never guesses an identity for older journals", async () => {
    const pending = file({ upload_context: {} }); const db = database(pending);
    expect(await recoverPromptReference(db.admin, pending)).toBeNull();
    expect(db.writes).toHaveLength(0); expect(mocks.read).not.toHaveBeenCalled();
  });
  it("refuses a reference outside the recorded owner's exact object path", async () => {
    const pending = file(); (pending.upload_context!.ref as StoredObjectRef).objectKey = "users/other/secret";
    const db = database(pending);
    expect(await recoverPromptReference(db.admin, pending)).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("does not revive deletion state that wins while the provider read is in progress", async () => {
    const pending = file(); const db = database(pending);
    db.controls.beforePublish = () => { db.files.set(id, { ...db.files.get(id)!, state: "deleting" }); };
    expect(await recoverPromptReference(db.admin, pending)).toBeNull();
    expect(db.files.get(id)?.state).toBe("deleting");
  });
  it("keeps one lease and one provider read under concurrent reconciliation", async () => {
    const pending = file(); const db = database(pending);
    const results = await Promise.all([recoverPromptReference(db.admin, pending), recoverPromptReference(db.admin, pending)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(db.files.size).toBe(1);
  });
  it("preserves a recovered receipt even when its database acknowledgement is lost", async () => {
    const pending = file(); const db = database(pending); db.controls.lostPublish = true;
    expect(await recoverPromptReference(db.admin, pending)).toBeNull();
    expect(db.files.get(id)?.state).toBe("available");
    expect(db.files.size).toBe(1);
  });
  it("retains missing-provider outcomes and backs off subsequent attempts", async () => {
    const pending = file(); const db = database(pending); mocks.read.mockRejectedValueOnce(new Error("offline"));
    expect(await recoverPromptReference(db.admin, pending)).toBeNull();
    expect(await recoverPromptReference(db.admin, db.files.get(id)!)).toBeNull();
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });
  it("recovers a Drive receipt only through its recorded account/metadata verifier", async () => {
    const pending = file();
    const ref = pending.upload_context!.ref as StoredObjectRef;
    pending.upload_context!.ref = { ...ref, providerId: "google-drive", kind: "connected", objectKey: "reserved-drive-file", externalId: "reserved-drive-file", metadata: { ...ref.metadata, driveAccountId: "original-account", folderId: "original-folder" } };
    const db = database(pending);
    expect((await recoverPromptReference(db.admin, pending))?.state).toBe("available");
    expect(mocks.drive).toHaveBeenCalledWith("owner", pending.upload_context!.ref, digest, 3, "image/png");
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("keeps changed-account verification failures pending", async () => {
    const pending = file(); const ref = pending.upload_context!.ref as StoredObjectRef;
    pending.upload_context!.ref = { ...ref, providerId: "google-drive", kind: "connected", objectKey: "reserved-drive-file", externalId: "reserved-drive-file", metadata: { ...ref.metadata, driveAccountId: "original-account", folderId: "original-folder" } };
    const db = database(pending); mocks.drive.mockRejectedValueOnce(new Error("wrong Google account"));
    expect(await recoverPromptReference(db.admin, pending)).toBeNull();
    expect(db.files.get(id)?.state).toBe("uploading");
  });
  it("bounds activity recovery to three aged, owner-scoped journals", async () => {
    const db = database();
    db.files.set("other", file({ id: "other", user_id: "foreign" }));
    await reconcilePromptReferences(db.admin, "owner");
    expect(db.limits).toEqual([3]);
    expect(db.files.get("other")?.state).toBe("uploading");
    expect(db.files.get(id)?.state).toBe("available");
  });
});
