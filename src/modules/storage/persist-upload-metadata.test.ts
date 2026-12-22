import { describe, expect, it, vi } from "vitest";
import { persistUploadMetadata } from "./persist-upload-metadata";
const row = { id: "asset", user_id: "owner", storage_ref: { providerId: "kavero-managed", objectKey: "unique-object", metadata: { backendProviderId: "local-filesystem" } } };
function setup() {
  const write = vi.fn(async (_row: Record<string, unknown>): Promise<{ data: Record<string, unknown> | null; error: unknown }> => ({ data: null, error: null }));
  const read = vi.fn(async (): Promise<{ data: Record<string, unknown> | null; error: unknown }> => ({ data: null, error: null }));
  const query = { eq: vi.fn(), maybeSingle: read };
  query.eq.mockReturnValue(query);
  const insert = vi.fn((value: Record<string, unknown>) => {
    const result = write(value);
    return Object.assign(result, { select: () => ({ single: () => result }) });
  });
  const from = vi.fn(() => ({ insert, select: () => query }));
  const input: Parameters<typeof persistUploadMetadata>[0] = {
    admin: { from } as unknown as Parameters<typeof persistUploadMetadata>[0]["admin"],
    table: "canvas_assets", row, identity: { storage_ref: row.storage_ref },
  };
  return { input, write, read, query };
}
describe("upload metadata reconciliation", () => {
  it("confirms an acknowledged insert without extra reads", async () => {
    const db = setup();
    expect((await persistUploadMetadata(db.input)).status).toBe("saved");
    expect(db.read).not.toHaveBeenCalled();
  });
  it("recovers a committed write after a lost acknowledgement without another insert", async () => {
    const db = setup();
    db.write.mockResolvedValueOnce({ data: null, error: new Error("lost acknowledgement") });
    db.read.mockResolvedValueOnce({ data: { ...row, storage_ref: { metadata: { backendProviderId: "local-filesystem" }, objectKey: "unique-object", providerId: "kavero-managed" } }, error: null });
    expect((await persistUploadMetadata(db.input)).status).toBe("saved");
    expect(db.write).toHaveBeenCalledTimes(1);
    expect(db.query.eq.mock.calls).toEqual([["id", "asset"], ["user_id", "owner"]]);
  });
  it("does not reinsert an absent row after response loss because it may have been deleted", async () => {
    const db = setup();
    db.write.mockResolvedValueOnce({ data: null, error: new Error("response lost after commit and user deletion") });
    expect(await persistUploadMetadata(db.input)).toEqual({ status: "failed", safeToClean: false });
    expect(db.write).toHaveBeenCalledTimes(1);
  });
  it("never treats absence after an uncertain write as permission to delete", async () => {
    const db = setup();
    db.write.mockResolvedValue({ data: null, error: new Error("network") });
    expect(await persistUploadMetadata(db.input)).toEqual({ status: "failed", safeToClean: false });
    expect(db.write).toHaveBeenCalledTimes(1);
  });
  it("permits cleanup only after a definite SQL rejection and confirmed absence", async () => {
    const db = setup();
    db.write.mockResolvedValueOnce({ data: null, error: { code: "23514" } });
    expect(await persistUploadMetadata(db.input)).toEqual({ status: "failed", safeToClean: true });
    expect(db.write).toHaveBeenCalledTimes(1);
  });
  it("preserves files if checking a rejected write fails", async () => {
    const db = setup();
    db.write.mockResolvedValueOnce({ data: null, error: { code: "23514" } });
    db.read.mockRejectedValueOnce(new Error("database unavailable"));
    expect(await persistUploadMetadata(db.input)).toEqual({ status: "failed", safeToClean: false });
  });
  it.each([{ ...row, user_id: "another-owner" }, { ...row, storage_ref: { ...row.storage_ref, objectKey: "another-object" } }])("refuses mismatched identity without overwriting or deleting", async record => {
    const db = setup();
    db.write.mockResolvedValueOnce({ data: null, error: { code: "23505" } });
    db.read.mockResolvedValueOnce({ data: record, error: null });
    expect(await persistUploadMetadata(db.input)).toEqual({ status: "failed", safeToClean: false });
    expect(db.write).toHaveBeenCalledTimes(1);
  });
  it("recovers a thrown transport error when the owned row exists", async () => {
    const db = setup();
    db.write.mockRejectedValueOnce(new Error("lost response"));
    db.read.mockResolvedValueOnce({ data: row, error: null });
    expect((await persistUploadMetadata(db.input)).status).toBe("saved");
  });
  it("returns only the existing receipt fields after recovery", async () => {
    const db = setup();
    db.input.returning = "id, created_at";
    db.write.mockResolvedValueOnce({ data: null, error: new Error("lost response") });
    db.read.mockResolvedValueOnce({ data: { ...row, created_at: "timestamp", private_extra: "not requested" }, error: null });
    expect(await persistUploadMetadata(db.input)).toEqual({ status: "saved", row: { id: "asset", created_at: "timestamp" } });
  });
  it("compares JSON identity after the same undefined-field omission used by transport", async () => {
    const db = setup();
    db.input.identity = { settings: { optional: undefined, aspectRatio: "1:1", extras: [undefined, null] } };
    db.write.mockResolvedValueOnce({ data: null, error: new Error("response lost") });
    db.read.mockResolvedValueOnce({ data: { ...row, settings: { aspectRatio: "1:1", extras: [null, null] } }, error: null });
    expect((await persistUploadMetadata(db.input)).status).toBe("saved");
  });

  it("handles concurrent same-ID submissions and lost acknowledgements without duplicate rows", async () => {
    const db = setup();
    const records = new Map<string, Record<string, unknown>>();
    db.write.mockImplementation(async value => {
      if (records.has(String(value.id))) return { data: null, error: { code: "23505" } };
      records.set(String(value.id), value);
      return { data: null, error: new Error("acknowledgement lost after commit") };
    });
    db.read.mockImplementation(async () => ({ data: records.get(row.id) ?? null, error: null }));
    expect((await Promise.all([persistUploadMetadata(db.input), persistUploadMetadata(db.input)])).map(result => result.status)).toEqual(["saved", "saved"]);
    expect(records.size).toBe(1);
  });
});
