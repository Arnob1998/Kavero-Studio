import { createAdminClient } from "@/lib/supabase/admin";
import type { SaveOutput } from "@/modules/generation/persistence/save-contract";

export async function prepareSaveDeletion(owner: string, batchId: string | null, imageId: string | null, files: boolean): Promise<string | null> {
  try {
    const admin = createAdminClient();
    if (!batchId && imageId) {
      const lookup = await admin.from("generation_save_outputs").select("batch_id").eq("id", imageId).eq("owner_id", owner).maybeSingle();
      if (lookup.error) throw lookup.error;
      if (!lookup.data) return null; // Confirmed legacy image: no retry worker.
      batchId = lookup.data.batch_id;
    }
    const result = await admin.rpc("tombstone_generation_save", { p_owner: owner, p_batch: batchId, p_image: imageId });
    if (result.error) {
      if (result.error.message === "generation-save-not-found") return null;
      throw result.error;
    }
    if (files && (result.data as SaveOutput[] ?? []).some(row => row.lease_until && Date.parse(row.lease_until) > Date.now())) {
      return "The save was stopped. Wait for its current upload to finish, then retry deleting these files.";
    }
    return null;
  } catch { return "Deletion could not be prepared. Ask your instance administrator to check setup, then try again."; }
}
