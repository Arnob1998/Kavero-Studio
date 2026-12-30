import { mkdir, mkdtemp, readFile, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalFilesystemStorageBackend } from "@/modules/storage/backends/local-filesystem/local-filesystem-backend";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistDurableGeneratedImages, attemptGeneratedSave } from "./save-service";
import { bytesSHA } from "./save-storage";
import type { SaveOutput, SaveBatch } from "./save-contract";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), resolve: vi.fn(), mapping: vi.fn(), ensure: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("./save-storage", async original => ({ ...await original<typeof import("./save-storage")>(), resolveSaveStorage: mocks.resolve, createSaveMapping: mocks.mapping, ensureSaveObject: mocks.ensure }));
const owner = "11111111-1111-4111-8111-111111111111";
const input = { userId: owner, prompt: "A design", model: "model", modelLabel: "Model", images: [{ id: "output-a", variant: 1, mimeType: "image/png", dataUrl: "data:image/png;base64,AQID" }], text: "", settings: {}, referenceImages: [] };
function database() {
  const batches = new Map<string, SaveBatch>(); const outputs = new Map<string, SaveOutput>();
  const controls = { registrationLost: false, finishLost: false, unavailable: false };
  const from = vi.fn((table: string) => {
    const filters: Array<[string, unknown]> = [];
    const rows = () => { const source = table === "generation_save_batches" ? batches : outputs; return [...source.values()].filter(value => filters.every(([key, expected]) => (value as unknown as Record<string, unknown>)[key] === expected)); };
    const query: Record<string, unknown> = {};
    query.select = () => query; query.eq = (key: string, value: unknown) => { filters.push([key, value]); return query; }; query.order = () => query;
    query.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
    query.then = (resolve: (result: unknown) => void) => Promise.resolve({ data: rows(), error: null }).then(resolve);
    return query;
  });
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (controls.unavailable) return { data: null, error: new Error("database unavailable") };
    if (name === "register_generation_save") {
      const batch = { id: args.p_batch, owner_id: args.p_owner, destination: args.p_destination, run_metadata: args.p_run, state: "open" } as SaveBatch;
      batches.set(batch.id, batch);
      for (const item of args.p_outputs as Array<Record<string, unknown>>) outputs.set(String(item.id), { id: String(item.id), owner_id: owner, batch_id: batch.id,
        output_id: String(item.outputId), variant: Number(item.variant), mime_type: String(item.mimeType), size_bytes: Number(item.sizeBytes), sha256: String(item.sha256),
        state: "pending", object_mapping: null, attempt_token: null, lease_until: null });
      return { data: controls.registrationLost ? null : [...outputs.values()], error: controls.registrationLost ? new Error("acknowledgement lost") : null };
    }
    const row = outputs.get(String(args.p_image));
    if (!row || row.owner_id !== args.p_owner) return { data: null, error: new Error("not found") };
    if (name === "claim_generation_save") {
      if (row.state !== "saved" && row.state !== "deleted" && !(row.state === "saving" && Date.parse(row.lease_until!) > Date.now())) Object.assign(row, { state: "saving", attempt_token: args.p_token, lease_until: new Date(Date.now()+120_000).toISOString() });
    } else {
      if (row.state === "deleted" || row.attempt_token !== args.p_token) return { data: null, error: new Error("attempt expired") };
      if (args.p_action === "mapping") row.object_mapping = args.p_mapping as SaveOutput["object_mapping"];
      if (args.p_action === "finish") { row.state = "saved"; if (controls.finishLost) return { data: null, error: new Error("lost publication response") }; }
      if (args.p_action === "fail" && row.state !== "saved") row.state = "failed";
    }
    return { data: { ...row }, error: null };
  });
  const admin = { from, rpc } as unknown as Parameters<typeof attemptGeneratedSave>[0]; mocks.admin.mockReturnValue(admin);
  return { admin, batches, outputs, controls, rpc };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolve.mockResolvedValue({ destination: { providerId: "kavero-managed", backendId: "local-filesystem", location: "root" } });
  mocks.ensure.mockResolvedValue(undefined);
  mocks.mapping.mockImplementation(async (batch, output) => ({ imageRef: { objectKey: output.id }, metadataRef: { objectKey: output.id+"-json" }, metadataBody: JSON.stringify({ generationId: batch.id }) }));
});
describe("durable generated-save service", () => {
  it("publishes stable per-output mappings and leaves original download bytes intact", async () => {
    const db = database(); const result = await persistDurableGeneratedImages(input);
    expect(result.saved).toBe(1); expect(result.recovery?.outputs[0]).toMatchObject({ outputId: "output-a", state: "saved" });
    expect(db.outputs.size).toBe(1); expect(mocks.ensure).toHaveBeenCalledTimes(2);
    expect(mocks.ensure.mock.calls[0][3]).toEqual(Buffer.from([1,2,3]));
  });
  it("recovers lost registration and final publication acknowledgements without another output row", async () => {
    const db = database(); db.controls.registrationLost = true; db.controls.finishLost = true;
    const result = await persistDurableGeneratedImages(input);
    expect(result.saved).toBe(1); expect(db.outputs.size).toBe(1); expect(db.rpc.mock.calls.filter(([name])=>name==="register_generation_save")).toHaveLength(1);
  });
  it("retains the registered save identity and exact references when storage fails, then retries only saving", async () => {
    const db = database(); mocks.ensure.mockRejectedValueOnce(new Error("connection interrupted"));
    const first = await persistDurableGeneratedImages(input);
    expect(first.recovery?.outputs[0].state).toBe("failed");
    const imageId = first.recovery!.outputs[0].imageId; const mapping = db.outputs.get(imageId)!.object_mapping;
    const next = await attemptGeneratedSave(db.admin, owner, imageId, Buffer.from([1,2,3]));
    expect(next.save?.state).toBe("saved"); expect(db.outputs.get(imageId)!.object_mapping).toEqual(mapping);
    expect(mocks.mapping).toHaveBeenCalledTimes(1); expect(db.outputs.size).toBe(1);
  });
  it("never uploads when the intent database is unavailable", async () => {
    const db = database(); db.controls.unavailable = true;
    const result = await persistDurableGeneratedImages(input);
    expect(result.saved).toBe(0); expect(result.recovery).toBeUndefined(); expect(mocks.ensure).not.toHaveBeenCalled();
  });
  it("rejects wrong bytes and foreign owners before attempting storage work", async () => {
    const db = database(); const first = await persistDurableGeneratedImages(input); const imageId = first.recovery!.outputs[0].imageId;
    db.outputs.get(imageId)!.state = "failed"; mocks.ensure.mockClear();
    expect((await attemptGeneratedSave(db.admin, owner, imageId, Buffer.from([9,9,9]))).status).toBe(409);
    expect((await attemptGeneratedSave(db.admin, "foreign", imageId, Buffer.from([1,2,3]))).status).toBe(404);
    expect(mocks.ensure).not.toHaveBeenCalled();
  });
  it("does not resume a deleted save or repeat an already confirmed save", async () => {
    const db = database(); const first = await persistDurableGeneratedImages(input); const imageId = first.recovery!.outputs[0].imageId; mocks.ensure.mockClear();
    expect((await attemptGeneratedSave(db.admin, owner, imageId, Buffer.from([1,2,3]))).status).toBe(200);
    db.outputs.get(imageId)!.state = "deleted";
    expect((await attemptGeneratedSave(db.admin, owner, imageId, Buffer.from([1,2,3]))).status).toBe(410);
    expect(mocks.ensure).not.toHaveBeenCalled();
  });
  it("does not steal a live lease from a concurrent request", async () => {
    const db = database(); const first = await persistDurableGeneratedImages(input); const row = db.outputs.get(first.recovery!.outputs[0].imageId)!;
    row.state="saving"; row.attempt_token="another-attempt"; row.lease_until=new Date(Date.now()+60_000).toISOString(); mocks.ensure.mockClear();
    expect((await attemptGeneratedSave(db.admin, owner, row.id, Buffer.from([1,2,3]))).status).toBe(202);
    expect(mocks.ensure).not.toHaveBeenCalled();
  });
  it("preserves output identity through partial success instead of shifting image positions", async () => {
    const db=database(); mocks.ensure.mockRejectedValueOnce(new Error("first output offline"));
    const result=await persistDurableGeneratedImages({...input,images:[...input.images,{...input.images[0],id:"output-b",variant:2}]});
    expect(result.saved).toBe(1); expect(result.recovery?.outputs.map(row=>[row.outputId,row.state])).toEqual([["output-a","failed"],["output-b","saved"]]);
    expect(db.outputs.size).toBe(2);
  });
  it("uses submission-supplied batch/output IDs without inventing another save identity", async () => {
    const db=database(), batchId=crypto.randomUUID(), imageId=crypto.randomUUID();
    const result=await persistDurableGeneratedImages({...input,saveIdentity:{batchId,imageIds:{"output-a":imageId}}});
    expect(result.recovery?.batchId).toBe(batchId); expect(result.recovery?.outputs[0]?.imageId).toBe(imageId);
    expect(db.outputs.get(imageId)?.batch_id).toBe(batchId);
  });
  it("does not write files if the predetermined save identity is incomplete", async () => {
    database();
    const result=await persistDurableGeneratedImages({...input,saveIdentity:{batchId:crypto.randomUUID(),imageIds:{}}});
    expect(result.saved).toBe(0); expect(mocks.ensure).not.toHaveBeenCalled();
  });

});

it("registers the original destination before an outage and retries there without redispatch", async () => {
  const db = database();
  const destination = { providerId: "google-drive", folderId: "first", driveAccountId: "owner-drive" } as const;
  mocks.resolve.mockRejectedValueOnce(Error("disconnected")).mockResolvedValue({ destination });
  const result = await persistDurableGeneratedImages({ ...input, destination });
  expect(result.recovery?.outputs[0].state).toBe("failed");
  expect(mocks.ensure).not.toHaveBeenCalled();
  const id = result.recovery!.outputs[0].imageId;
  const retry = await attemptGeneratedSave(db.admin, owner, id, Buffer.from([1,2,3]));
  expect(retry.save?.state).toBe("saved");
  expect(mocks.resolve.mock.calls.every(call => JSON.stringify(call[2]) === JSON.stringify(destination))).toBe(true);
  expect(db.outputs.size).toBe(1);
});

it("does not send an unbound job to storage that was connected later", async () => {
  const db = database();
  const result = await persistDurableGeneratedImages({ ...input, destination: null });
  expect(result.saved).toBe(0);
  expect(result.warning).toBeTruthy();
  expect(db.rpc).not.toHaveBeenCalled();
  expect(mocks.resolve).not.toHaveBeenCalled();
});

it("keeps metadata off a replacement volume and resumes the pair on the original volume", async () => {
  const db = database();
  const real = await vi.importActual<typeof import("./save-storage")>("./save-storage");
  mocks.resolve.mockImplementation(real.resolveSaveStorage);
  mocks.mapping.mockImplementation(real.createSaveMapping);
  mocks.ensure.mockImplementation(real.ensureSaveObject);

  const sandbox = await mkdtemp(join(tmpdir(), "kavero-save-pair-"));
  const root = join(sandbox, "mounted");
  const original = join(sandbox, "original");
  try {
    await mkdir(root);
    const backend = createLocalFilesystemStorageBackend({ root });
    const upload = backend.uploadObject.bind(backend);
    const writes: string[] = [];
    backend.uploadObject = async request => {
      const receipt = await upload(request);
      writes.push(request.purpose);
      if (writes.length === 1) {
        await rename(root, original);
        await mkdir(root);
      }
      return receipt;
    };
    const env = { KAVERO_STORAGE_PROVIDER: "kavero-managed", KAVERO_LOCAL_STORAGE_ROOT: root, KAVERO_MANAGED_STORAGE_BACKEND: "local-filesystem" };
    const options = { env, managedBackend: backend };
    const first = await persistDurableGeneratedImages(input, options);
    expect(first.saved).toBe(0);
    expect(first.recovery?.outputs[0].state).toBe("failed");
    expect(writes).toEqual(["generated-image"]);
    expect(await readdir(root)).toEqual([]);

    const imageId = first.recovery!.outputs[0].imageId;
    const mapping = db.outputs.get(imageId)!.object_mapping!;
    await rename(root, join(sandbox, "replacement"));
    await rename(original, root);
    env.KAVERO_STORAGE_PROVIDER = "google-drive";
    const retry = await attemptGeneratedSave(db.admin, owner, imageId, Buffer.from([1, 2, 3]), options);
    expect(retry.save).toMatchObject({ state: "saved", imageId, outputId: "output-a" });
    expect(writes).toEqual(["generated-image", "generated-metadata"]);
    expect(await readFile(join(root, mapping.imageRef.objectKey))).toEqual(Buffer.from([1, 2, 3]));
    expect(await readFile(join(root, mapping.metadataRef.objectKey), "utf8")).toBe(mapping.metadataBody);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});
