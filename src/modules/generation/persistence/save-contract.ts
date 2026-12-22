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
export type GenerationSaveRecovery = { ownerId: string; batchId: string; outputs: SaveSummary[] };
export function saveSummary(output: SaveOutput): SaveSummary {
  return { imageId: output.id, outputId: output.output_id, state: output.state };
}
