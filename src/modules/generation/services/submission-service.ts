import { createHash, randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { GenerateRequestInput } from "./generate-request";
import type { PersistGeneratedImage } from "../persistence/persist-generated-images";

type Admin = ReturnType<typeof createAdminClient>;
type Submission = { id: string; owner_id: string; client_key: string; fingerprint: string; runner_token: string; variant_count: number };
type Variant = { submission_id: string; owner_id: string; variant: number; state: string; dispatch_token: string | null; outputs: unknown; save_batch_id: string | null };
type ImageResult = { images: PersistGeneratedImage[] };
const row = <T>(data: unknown) => (Array.isArray(data) ? data[0] : data) as T | undefined;
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, canonical(v)]));
  return value;
}

/** Hash only: no provider keys, prompt text or reference image bodies in receipts. */
export function submissionFingerprint(input: GenerateRequestInput, selection: unknown) {
  const { clientRunId: _key, referenceImage: _legacy, referenceImages: _references, ...rest } = input;
  const references = input.referenceImages ?? (input.referenceImage ? [input.referenceImage] : []);
  return digest(JSON.stringify(canonical({ input: rest, selection, references: references.map(image => ({
    mimeType: image.mimeType, name: image.name, sha256: digest(Buffer.from(image.dataUrl.split(",")[1] ?? "", "base64")),
  })) })));
}

function outputIdentity(submission: string, variant: number, index: number) {
  const bytes = createHash("sha256").update(`${submission}/${variant}/${index}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 15) | 80; bytes[8] = (bytes[8]! & 63) | 128;
  const h = bytes.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function descriptors(images: PersistGeneratedImage[]) {
  return images.map(image => {
    const prefix = `data:${image.mimeType};base64,`;
    if (!image.dataUrl.startsWith(prefix)) throw new Error("Invalid generated output.");
    const bytes = Buffer.from(image.dataUrl.slice(prefix.length), "base64");
    if (!bytes.length) throw new Error("Invalid generated output.");
    return { id: image.id, mimeType: image.mimeType, sizeBytes: bytes.length, sha256: digest(bytes) };
  });
}

export async function beginGenerationSubmission(owner: string, input: GenerateRequestInput, selection: unknown,
  adminFactory: () => Admin = createAdminClient): Promise<{ operation: GenerationSubmission } | { response: Response }> {
  if (!input.clientRunId) return { response: Response.json({ error: "A stable clientRunId is required for generation.",
    details: { code: "generation-submission-id-required", retryable: false } }, { status: 400 }) };
  const id = randomUUID(), runner = randomUUID(), key = input.clientRunId;
  const fingerprint = submissionFingerprint(input, selection);
  try {
    const admin = adminFactory();
    const result = await admin.rpc("register_generation_submission", { p_owner: owner, p_id: id, p_key: key,
      p_fingerprint: fingerprint, p_token: runner, p_count: input.count });
    let registered = row<Submission>(result.data);
    if (result.error || !registered) {
      // Read only after uncertain registration; never blindly replay the write.
      const read = await admin.from("generation_submissions").select("*").eq("owner_id", owner).eq("client_key", key).maybeSingle();
      if (read.error || !read.data) throw new Error("Submission registration unavailable.");
      registered = read.data as Submission;
    }
    if (registered.owner_id !== owner || registered.client_key !== key) throw new Error("Submission ownership unavailable.");
    if (registered.fingerprint !== fingerprint || registered.variant_count !== input.count) {
      return { response: Response.json({ error: "This submission ID already belongs to different generation parameters.", details: { code: "generation-submission-conflict" } }, { status: 409 }) };
    }
    if (registered.runner_token !== runner || registered.id !== id) {
      // No image bytes are cached here. Browser/status recovery is PD-6C.
      return { response: Response.json({ error: "This generation was already submitted. Its outcome may be unknown; it was not started again.",
        details: { code: "generation-submission-exists", submissionId: registered.id, retryable: false } }, { status: 409 }) };
    }
    return { operation: new GenerationSubmission(admin, registered) };
  } catch {
    return { response: Response.json({ error: "Generation submission tracking is unavailable. No new provider work was started. Ask your administrator to check database setup.",
      details: { code: "generation-submission-unavailable", retryable: false } }, { status: 503 }) };
  }
}

export class GenerationSubmission {
  private received = new Map<number, { token: string; outputs: ReturnType<typeof descriptors> }>();
  private receiptUnconfirmed = false;
  constructor(private admin: Admin, private receipt: Submission) {}
  get id() { return this.receipt.id; }
  get warning() { return this.receiptUnconfirmed ? "Some generation receipts could not be confirmed. Keep the received images; do not repeat this submission." : null; }
  saveIdentity(images: PersistGeneratedImage[]) {
    return { batchId: this.id, imageIds: Object.fromEntries(images.map(image => [image.id, image.id])) };
  }
  private args(variant: number, token: string) { return { p_owner: this.receipt.owner_id, p_id: this.id, p_variant: variant, p_token: token }; }

  async runVariant<T extends ImageResult>(index: number, signal: AbortSignal, generate: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const variant = index + 1, token = randomUUID();
    const claimed = await this.admin.rpc("claim_generation_dispatch", { ...this.args(variant, token), p_runner: this.receipt.runner_token });
    const claim = row<Variant>(claimed.data);
    // A lost dispatch ack is deliberately NOT recovered into permission to call.
    if (claimed.error || !claim || claim.owner_id !== this.receipt.owner_id || claim.submission_id !== this.id
      || claim.variant !== variant || claim.dispatch_token !== token || claim.state !== "dispatched") {
      throw new Error("Provider dispatch could not be confirmed. This variant was not started again.");
    }
    try {
      signal.throwIfAborted();
      const result = await generate();
      const images = result.images.map((image, i) => ({ ...image, id: outputIdentity(this.id, variant, i), variant }));
      const outputs = descriptors(images);
      this.received.set(variant, { token, outputs });
      try {
        const marked = await this.admin.rpc("checkpoint_generation_dispatch", { ...this.args(variant, token), p_action: "received", p_outputs: outputs });
        const receipt = row<Variant>(marked.data);
        if (marked.error || receipt?.state !== "received" || JSON.stringify(canonical(receipt.outputs)) !== JSON.stringify(canonical(outputs))) this.receiptUnconfirmed = true;
      } catch { this.receiptUnconfirmed = true; }
      // Never discard real returned bytes just because their receipt ack was lost.
      return { ...result, images };
    } catch (error) {
      try { await this.admin.rpc("checkpoint_generation_dispatch", { ...this.args(variant, token), p_action: "unknown" }); } catch { /* Dispatched already excludes replay. */ }
      throw error;
    }
  }

  async cancelQueued() {
    try {
      const result = await this.admin.rpc("cancel_queued_generation_dispatches", { p_owner: this.receipt.owner_id, p_id: this.id, p_runner: this.receipt.runner_token });
      if (result.error) this.receiptUnconfirmed = true;
    } catch { this.receiptUnconfirmed = true; }
  }

  async confirmSaveHandoff() {
    for (const [variant, { token }] of this.received) {
      try {
        const result = await this.admin.rpc("checkpoint_generation_dispatch", { ...this.args(variant, token), p_action: "handoff" });
        if (result.error || row<Variant>(result.data)?.save_batch_id !== this.id) this.receiptUnconfirmed = true;
      } catch { this.receiptUnconfirmed = true; }
    }
  }
}
