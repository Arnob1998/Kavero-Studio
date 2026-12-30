import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredObjectRef } from "@/modules/storage/storage-provider";
import { preparePromptReferences, cleanupPromptReferences, type PromptReferenceFile } from "./prompt-reference-files";

const mocks = vi.hoisted(() => ({ plan: vi.fn(), upload: vi.fn(), remove: vi.fn(), recover: vi.fn(), reconcile: vi.fn() }));
vi.mock("./prompt-reference-recovery", () => ({ recoverPromptReference: mocks.recover, reconcilePromptReferences: mocks.reconcile }));
vi.mock("./prompt-reference-storage", () => ({
  planPromptReferenceUpload: mocks.plan, deletePromptReferenceObject: mocks.remove,
}));
const ref: StoredObjectRef = {
  providerId: "kavero-managed", kind: "managed", purpose: "prompt-reference", objectKey: "owned-file",
  status: "available", version: 1, metadata: { backendProviderId: "local-filesystem" },
};
const image = { name: "image.png", mimeType: "image/png" as const, size: 3, dataUrl: "data:image/png;base64,AAAA" };
const id = "11111111-1111-4111-8111-111111111111";
function file(overrides: Partial<PromptReferenceFile> = {}): PromptReferenceFile {
  return { id, user_id: "owner", name: "saved.png", mime_type: "image/png", size_bytes: 3, state: "available", storage_ref: ref, ...overrides };
}
function database() {
  const files = new Map<string, PromptReferenceFile>();
  const controls = { insertError: false, receiptErrors: 0 };
  const from = vi.fn(() => {
    let operation = "read", payload: any, states: string[] | undefined;
    const filters = new Map();
    const execute = () => {
      if (operation === "insert") {
        if (controls.insertError) return { error: { message: "missing migration" } };
        files.set(payload.id, { ...payload, storage_ref: null });
        return { error: null };
      }
      if (operation === "update" && controls.receiptErrors-- > 0) return { data: null, error: { message: "lost receipt" } };
      let value = [...files.values()].find((row: any) => [...filters].every(([key, expected]) => row[key] === expected) && (!states || states.includes(row.state)));
      if (value && operation === "update") {
        value = { ...value, ...payload };
        files.set(value!.id, value!);
      }
      return { data: value ?? null, error: null };
    };
    const query: any = {
      insert: vi.fn((input) => { operation = "insert"; payload = input; return query; }),
      update: vi.fn((input) => { operation = "update"; payload = input; return query; }),
      select: vi.fn(() => query),
      eq: vi.fn((key, value) => { filters.set(key, value); return query; }),
      in: vi.fn((_key, values) => { states = values; return query; }),
      maybeSingle: vi.fn(async () => execute()),
      then: (resolve: (value: unknown) => void) => resolve(execute()),
    };
    return query;
  });
  const admin = { from, rpc: vi.fn() };
  return { files, controls, admin: admin as any };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.upload.mockResolvedValue(ref);
  mocks.plan.mockResolvedValue({ context: { providerId: "kavero-managed", name: "unique.png" }, upload: mocks.upload });
  mocks.remove.mockResolvedValue(undefined);
  mocks.reconcile.mockResolvedValue(undefined);
});

describe("prompt reference persistence", () => {
  it("journals before uploading and persists only a small owned reference", async () => {
    const db = database();
    mocks.upload.mockImplementation(async (bytes) => {
      expect([...db.files.values()][0]).toMatchObject({ state: "uploading", storage_ref: null });
      expect(bytes.length).toBe(3);
      return ref;
    });
    const result = await preparePromptReferences(db.admin, "owner", [image]);
    expect(result.references[0]).toMatchObject({ name: image.name, mimeType: image.mimeType, size: 3 });
    expect(result.references[0].src).toBe("/api/prompt-references/" + result.references[0].assetId);
    expect(JSON.stringify(result.references)).not.toContain("base64");
    expect([...db.files.values()][0]).toMatchObject({ state: "available", storage_ref: ref });
  });
  it("reuses an owned file without invoking the current write provider", async () => {
    const db = database(); db.files.set(id, file());
    const result = await preparePromptReferences(db.admin, "owner", [{ ...image, dataUrl: undefined, assetId: id }]);
    expect(result.references[0].assetId).toBe(id);
    expect(mocks.plan).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("reuses a recovered owned journal without creating or uploading another file", async () => {
    const db = database(); db.files.set(id, file({ state: "uploading", storage_ref: null }));
    mocks.recover.mockResolvedValueOnce(file());
    const result = await preparePromptReferences(db.admin, "owner", [{ ...image, dataUrl: undefined, assetId: id }]);
    expect(result.references[0].assetId).toBe(id);
    expect(mocks.recover).toHaveBeenCalledWith(db.admin, expect.objectContaining({ id, user_id: "owner" }));
    expect(mocks.plan).not.toHaveBeenCalled(); expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("keeps changed-image input from being silently adopted into an existing journal", async () => {
    const db = database(); db.files.set(id, file({ state: "uploading", storage_ref: null, upload_context: { sha256: "different" } }));
    await expect(preparePromptReferences(db.admin, "owner", [{ ...image, assetId: id }])).rejects.toThrow("differs");
    expect(mocks.recover).not.toHaveBeenCalled(); expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("rejects foreign and deletion-claimed files", async () => {
    for (const row of [file({ user_id: "other" }), file({ state: "deleting" })]) {
      const db = database(); db.files.set(id, row);
      await expect(preparePromptReferences(db.admin, "owner", [{ ...image, dataUrl: undefined, assetId: id }])).rejects.toThrow("no longer available");
    }
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("never uploads if its journal cannot be created", async () => {
    const db = database(); db.controls.insertError = true;
    await expect(preparePromptReferences(db.admin, "owner", [image])).rejects.toMatchObject({ status: 503 });
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("replays the same receipt after an acknowledgement error", async () => {
    const db = database(); db.controls.receiptErrors = 1;
    const result = await preparePromptReferences(db.admin, "owner", [image]);
    expect(result.references).toHaveLength(1);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });
  it("retains an uncertain upload intent without deleting its remote file", async () => {
    const db = database(); db.controls.receiptErrors = 2;
    await expect(preparePromptReferences(db.admin, "owner", [image])).rejects.toThrow("receipt");
    expect([...db.files.values()][0].state).toBe("uploading");
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("keeps the same pending ID through a failed receipt and a later save of the original image", async () => {
    const db = database(); db.controls.receiptErrors = 2;
    const failure = await preparePromptReferences(db.admin, "owner", [image]).catch(error => error);
    const pending = failure.preparedReferences[0];
    expect(pending.pending).toBe(true);
    mocks.recover.mockImplementationOnce(async (_admin, row) => ({ ...row, state: "available", storage_ref: ref }));
    const result = await preparePromptReferences(db.admin, "owner", [{ ...image, assetId: pending.reference.assetId }]);
    expect(result.references[0].assetId).toBe(pending.reference.assetId);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.plan).toHaveBeenCalledTimes(1);
    expect(db.files.size).toBe(1);
  });
  it("returns receipts for completed images when a later upload fails", async () => {
    const db = database();
    mocks.upload.mockResolvedValueOnce(ref).mockRejectedValueOnce(new Error("provider offline"));
    await expect(preparePromptReferences(db.admin, "owner", [image, image])).rejects.toMatchObject({
      preparedReferences: [{ index: 0, reference: expect.objectContaining({ assetId: expect.any(String) }) }, { index: 1, pending: true, reference: expect.objectContaining({ assetId: expect.any(String) }) }],
    });
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("never fetches arbitrary input URLs on the server", async () => {
    const db = database();
    await expect(preparePromptReferences(db.admin, "owner", [{ ...image, dataUrl: undefined, src: "https://example.com/image.png" }])).rejects.toThrow("Reattach");
    expect(mocks.plan).not.toHaveBeenCalled();
  });
});

describe("deferred reference cleanup", () => {
  it("keeps an interrupted cleanup pending and finishes the other claims", async () => {
    const db = database();
    const first = file({ state: "deleting", cleanup_token: id });
    const second = file({
      id: "22222222-2222-4222-8222-222222222222", state: "deleting", cleanup_token: crypto.randomUUID(),
      storage_ref: { ...ref, objectKey: "another-file" },
    });
    db.admin.rpc.mockResolvedValueOnce({ data: [first, second], error: null })
      .mockRejectedValueOnce(new Error("lost acknowledgement"))
      .mockResolvedValueOnce({ error: null });
    expect(await cleanupPromptReferences(db.admin, "owner")).toEqual({ deleted: 1, pending: 1 });

    const renewed = { ...first, cleanup_token: crypto.randomUUID() };
    db.admin.rpc.mockResolvedValueOnce({ data: [renewed], error: null }).mockResolvedValueOnce({ error: null });
    expect(await cleanupPromptReferences(db.admin, "owner")).toEqual({ deleted: 1, pending: 0 });
    expect(db.admin.rpc).toHaveBeenLastCalledWith("finish_prompt_reference_cleanup", {
      p_user_id: "owner", p_id: id, p_token: renewed.cleanup_token, p_deleted: true,
    });
  });
  it("only deletes rows claimed for this owner and completes their exact lease", async () => {
    const db = database();
    db.admin.rpc.mockResolvedValueOnce({ data: [file({ state: "deleting", cleanup_token: id })], error: null }).mockResolvedValue({ error: null });
    expect(await cleanupPromptReferences(db.admin, "owner")).toEqual({ deleted: 1, pending: 0 });
    expect(db.admin.rpc).toHaveBeenCalledWith("claim_unused_prompt_references", { p_user_id: "owner" });
    expect(db.admin.rpc).toHaveBeenCalledWith("finish_prompt_reference_cleanup", { p_user_id: "owner", p_id: id, p_token: id, p_deleted: true });
  });
  it("retains cleanup state for retry if a provider is disconnected", async () => {
    const db = database();
    db.admin.rpc.mockResolvedValueOnce({ data: [file({ state: "deleting", cleanup_token: id })], error: null }).mockResolvedValue({ error: null });
    mocks.remove.mockRejectedValue(new Error("offline"));
    expect(await cleanupPromptReferences(db.admin, "owner")).toEqual({ deleted: 0, pending: 1 });
    expect(db.admin.rpc).toHaveBeenLastCalledWith("finish_prompt_reference_cleanup", expect.objectContaining({ p_deleted: false }));
  });
  it("does not delete unclaimed or foreign rows", async () => {
    const db = database();
    db.admin.rpc.mockResolvedValue({ data: [file(), file({ state: "deleting", cleanup_token: id, user_id: "other" })], error: null });
    await cleanupPromptReferences(db.admin, "owner");
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
