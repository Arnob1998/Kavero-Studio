import type { StoredObjectRef } from "@/modules/storage/storage-provider";

export type SaveDestination =
  | { providerId: "kavero-managed"; backendId: "supabase-storage" | "local-filesystem"; location: string }
  | { providerId: "google-drive"; driveAccountId: string; folderId: string };
export type SaveMapping = { imageRef: StoredObjectRef; metadataRef: StoredObjectRef; metadataBody: string };
export type SaveOutput = {
  id: string; batch_id: string; owner_id: string; output_id: string; variant: number;
  mime_type: string; size_bytes: number; sha256: string;
  object_mapping: SaveMapping | null;
  state: "pending" | "saving" | "failed" | "saved" | "deleted";
  attempt_token: string | null; lease_until: string | null;
};
export type SaveBatch = { id: string; owner_id: string; destination: SaveDestination; run_metadata: Record<string, unknown>; state: "open" | "deleted" };
export type SaveSummary = { imageId: string; outputId: string; state: SaveOutput["state"] };
export type GenerationSaveRecovery = { ownerId: string; batchId: string; resolvedWithoutImage?: number[]; outputs: SaveSummary[] };
export function saveSummary(output: SaveOutput): SaveSummary {
  return { imageId: output.id, outputId: output.output_id, state: output.state };
}

// Only a matching terminal receipt can release retained image bytes.
export function readSaveReceipt(value: unknown, status: number, expected: SaveSummary): SaveSummary | null {
  if (!value || typeof value !== "object" ||
      !("imageId" in value) || value.imageId !== expected.imageId ||
      !("outputId" in value) || value.outputId !== expected.outputId ||
      !("state" in value)) return null;

  const { state } = value;
  if ((state === "saved" && status === 200) ||
      (state === "deleted" && status === 410) ||
      ((state === "pending" || state === "saving" || state === "failed") && (status === 202 || status === 503))) {
    return { imageId: expected.imageId, outputId: expected.outputId, state };
  }
  return null;
}
