// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { beginGenerationSubmission, submissionFingerprint } from "./submission-service";
import { generateRequestSchema } from "./generate-request";
import type { createAdminClient } from "@/lib/supabase/admin";

function database() {
  const submissions = new Map<string, Record<string, unknown>>();
  const variants = new Map<string, Record<string, unknown>>();
  const controls = { unavailable: false, registrationLost: false, claimLost: false, receivedLost: false, handoffLost: false, readUnavailable: false };
  const rpc = vi.fn(async (name: string, a: Record<string, unknown>) => {
    if (controls.unavailable) return { data: null, error: new Error("unavailable") };
    if (name === "register_generation_submission") {
      const key = `${a.p_owner}/${a.p_key}`;
      let receipt = submissions.get(key);
      if (!receipt) {
        receipt = { id: a.p_id, owner_id: a.p_owner, client_key: a.p_key, fingerprint: a.p_fingerprint, runner_token: a.p_token, variant_count: a.p_count };
        submissions.set(key, receipt);
        for (let variant = 1; variant <= Number(a.p_count); variant++) variants.set(`${a.p_id}/${variant}`, {
          submission_id: a.p_id, owner_id: a.p_owner, variant, state: "queued", dispatch_token: null, outputs: null, save_batch_id: null,
        });
      }
      if (controls.registrationLost || receipt.fingerprint !== a.p_fingerprint) return { data: null, error: new Error("ack lost or conflict") };
      return { data: [structuredClone(receipt)], error: null };
    }
    if (name === "cancel_queued_generation_dispatches") {
      for (const v of variants.values()) if (v.submission_id === a.p_id && v.state === "queued") v.state = "cancelled";
      return { data: null, error: null };
    }
    const variant = variants.get(`${a.p_id}/${a.p_variant}`);
    if (!variant || variant.owner_id !== a.p_owner) return { data: null, error: new Error("not owned") };
    if (name === "claim_generation_dispatch") {
      if (variant.state === "queued") { variant.state = "dispatched"; variant.dispatch_token = a.p_token; }
      if (controls.claimLost) return { data: null, error: new Error("claim ack lost") };
    } else {
      if (variant.dispatch_token !== a.p_token) return { data: null, error: new Error("fenced") };
      if (a.p_action === "received") {
        variant.state = "received"; variant.outputs = a.p_outputs;
        if (controls.receivedLost) return { data: null, error: new Error("receipt ack lost") };
      }
      if (a.p_action === "unknown" && variant.state === "dispatched") variant.state = "unknown";
      if (a.p_action === "handoff") {
        if (controls.handoffLost) return { data: null, error: new Error("handoff unavailable") };
        variant.save_batch_id = a.p_id;
      }
    }
    return { data: [structuredClone(variant)], error: null };
  });
  const from = vi.fn(() => {
    const filters: Record<string, unknown> = {};
    const query = { select: () => query, eq: (key: string, value: unknown) => { filters[key] = value; return query; },
      maybeSingle: async () => ({ data: controls.readUnavailable ? null : [...submissions.values()].find(row => Object.entries(filters).every(([key, value]) => row[key] === value)) ?? null,
        error: controls.readUnavailable ? new Error("read unavailable") : null }) };
    return query;
  });
  return { submissions, variants, controls, rpc, from, admin: { rpc, from } as unknown as ReturnType<typeof createAdminClient> };
}
const input = (overrides = {}) => generateRequestSchema.parse({ prompt: "Draw a tree", modelAlias: "kavero-image-generation-default", clientRunId: "client-run", ...overrides });
const selection = { model: "gemini", transport: "direct" };
const signal = () => new AbortController().signal;
const provider = () => ({ text: "image", images: [{ id: "temporary-id", variant: 1, mimeType: "image/png", dataUrl: "data:image/png;base64,AQID" }] });
async function start(db: ReturnType<typeof database>, owner = "owner", overrides = {}) {
  const result = await beginGenerationSubmission(owner, input(overrides), selection, () => db.admin);
  if (!("operation" in result)) throw new Error(`Unexpected response ${result.response.status}`);
  return result.operation;
}

describe("durable generation submission service", () => {
  it("fingerprints normalized parameters and reference bytes without persisting their content", () => {
    expect(submissionFingerprint(input(), selection)).toBe(submissionFingerprint(input({ clientRunId: "other" }), selection));
    expect(submissionFingerprint(input(), selection)).not.toBe(submissionFingerprint(input({ prompt: "Changed" }), selection));
    const image = { dataUrl: "data:image/png;base64,AQID", mimeType: "image/png" };
    expect(submissionFingerprint(input({ referenceImage: image }), selection)).toBe(submissionFingerprint(input({ referenceImages: [image] }), selection));
    expect(submissionFingerprint(input(), selection)).not.toBe(submissionFingerprint(input(), { ...selection, transport: "gateway" }));
  });

  it("registers before dispatch and hands deterministic output IDs to the existing save contract", async () => {
    const db = database(), operation = await start(db);
    const generate = vi.fn(async () => provider());
    const result = await operation.runVariant(0, signal(), generate);
    expect(generate).toHaveBeenCalledOnce();
    expect(result.images[0]!.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(operation.saveIdentity(result.images)).toEqual({ batchId: operation.id, imageIds: { [result.images[0]!.id]: result.images[0]!.id } });
    const receipt = db.variants.get(`${operation.id}/1`)!;
    expect(receipt.state).toBe("received");
    const serialized = JSON.stringify([...db.submissions.values(), ...db.variants.values()]);
    expect(serialized).not.toContain("Draw a tree"); expect(serialized).not.toContain("AQID"); expect(serialized).not.toContain("dataUrl");
    await operation.confirmSaveHandoff(); expect(receipt.save_batch_id).toBe(operation.id);
  });

  it("excludes duplicate requests across independent service instances and allows deliberate new IDs/owners", async () => {
    const db = database();
    const results = await Promise.all([beginGenerationSubmission("owner", input(), selection, () => db.admin), beginGenerationSubmission("owner", input(), selection, () => db.admin)]);
    expect(results.filter(r => "operation" in r)).toHaveLength(1);
    const duplicate = results.find(r => "response" in r)!;
    expect("response" in duplicate && duplicate.response.status).toBe(409);
    await start(db, "another-owner"); await start(db, "owner", { clientRunId: "deliberate-rerun" });
    expect(db.submissions.size).toBe(3);
  });

  it("conflicts on changed payload and fails closed when registration/read cannot be confirmed", async () => {
    const db = database(); await start(db);
    const conflict = await beginGenerationSubmission("owner", input({ prompt: "Changed" }), selection, () => db.admin);
    expect("response" in conflict && conflict.response.status).toBe(409);
    db.controls.unavailable = true;
    const unavailable = await beginGenerationSubmission("new-owner", input(), selection, () => db.admin);
    expect("response" in unavailable && unavailable.response.status).toBe(503);
    db.controls.registrationLost = true; db.controls.unavailable = false; db.controls.readUnavailable = true;
    const lost = await beginGenerationSubmission("new-owner", input(), selection, () => db.admin);
    expect("response" in lost && lost.response.status).toBe(503);
  });

  it("recovers its own lost registration acknowledgement with one read and never replays registration", async () => {
    const db = database(); db.controls.registrationLost = true;
    const operation = await start(db);
    expect(db.rpc.mock.calls.filter(([name]) => name === "register_generation_submission")).toHaveLength(1);
    await operation.runVariant(0, signal(), async () => provider());
  });

  it("never dispatches after a lost claim ack, including after simulated process restart", async () => {
    const db = database(), operation = await start(db); db.controls.claimLost = true;
    const generate = vi.fn(async () => provider());
    await expect(operation.runVariant(0, signal(), generate)).rejects.toThrow("dispatch could not be confirmed");
    expect(generate).not.toHaveBeenCalled(); expect(db.variants.get(`${operation.id}/1`)?.state).toBe("dispatched");
    db.controls.claimLost = false;
    const duplicate = await beginGenerationSubmission("owner", input(), selection, () => db.admin);
    expect("response" in duplicate && duplicate.response.status).toBe(409);
    await expect(operation.runVariant(0, signal(), generate)).rejects.toThrow(); expect(generate).not.toHaveBeenCalled();
  });

  it("marks uncertain provider failures without replaying them", async () => {
    const db = database(), operation = await start(db);
    const generate = vi.fn(async () => { throw new Error("connection lost after provider accepted"); });
    await expect(operation.runVariant(0, signal(), generate)).rejects.toThrow("connection lost");
    expect(db.variants.get(`${operation.id}/1`)?.state).toBe("unknown");
    await expect(operation.runVariant(0, signal(), generate)).rejects.toThrow(); expect(generate).toHaveBeenCalledOnce();
  });

  it("preserves exact received bytes on receipt/handoff ack loss and cannot redispatch", async () => {
    const db = database(), operation = await start(db); db.controls.receivedLost = true; db.controls.handoffLost = true;
    const generate = vi.fn(async () => provider());
    const result = await operation.runVariant(0, signal(), generate);
    expect(result.images[0]?.dataUrl).toBe(provider().images[0]?.dataUrl); expect(operation.warning).toContain("Keep the received images");
    await operation.confirmSaveHandoff();
    await expect(operation.runVariant(0, signal(), generate)).rejects.toThrow(); expect(generate).toHaveBeenCalledOnce();
  });

  it("leaves never-started variants cancelled without changing consumed dispatch receipts", async () => {
    const db = database(), operation = await start(db, "owner", { count: 3 });
    await operation.runVariant(0, signal(), async () => provider()); await operation.cancelQueued();
    expect([...db.variants.values()].map(v => v.state)).toEqual(["received", "cancelled", "cancelled"]);
    await expect(operation.runVariant(1, signal(), async () => provider())).rejects.toThrow();
  });

  it("does not claim any dispatch for an already aborted request", async () => {
    const db = database(), operation = await start(db), controller = new AbortController(); controller.abort();
    await expect(operation.runVariant(0, controller.signal, async () => provider())).rejects.toThrow();
    expect(db.rpc.mock.calls.filter(([name]) => name === "claim_generation_dispatch")).toHaveLength(0);
  });
  it("refuses requests without a stable caller identity before registration", async () => {
    const db = database();
    const result = await beginGenerationSubmission("owner", input({ clientRunId: undefined }), selection, () => db.admin);
    expect("response" in result && result.response.status).toBe(400); expect(db.rpc).not.toHaveBeenCalled();
  });

});
