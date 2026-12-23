import { createAdminClient } from "@/lib/supabase/admin";
import { resolveSaveStorage } from "@/modules/generation/persistence/save-storage";
import type { SaveDestination, SaveOutput } from "@/modules/generation/persistence/save-contract";

export async function prepareSaveDeletion(owner: string, batchId: string | null, imageId: string | null, files: boolean): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const linked = "An image is used in Canvas. Remove it from all saved designs before deleting it from Gallery.";
    async function claimLegacy() {
      const claim = await admin.rpc("claim_legacy_gallery_deletion", { p_owner: owner, p_batch: batchId, p_image: imageId });
      if (claim.error?.message === "gallery-image-used-in-canvas") return linked;
      if (claim.error) throw claim.error;
      return null;
    }
    if (!batchId && imageId) {
      const lookup = await admin.from("generation_save_outputs").select("batch_id").eq("id", imageId).eq("owner_id", owner).maybeSingle();
      if (lookup.error) throw lookup.error;
      if (!lookup.data) return await claimLegacy();
      batchId = lookup.data.batch_id;
    }
    if (files && batchId) {
      const batch = await admin.from("generation_save_batches").select("destination")
        .eq("id", batchId).eq("owner_id", owner).maybeSingle();
      if (batch.error) throw batch.error;
      // A replacement volume can return "missing" for every file. Verify the
      // original location before revoking the Gallery entry or trusting a 404.
      if (batch.data) {
        const destination = batch.data.destination as SaveDestination;
        if (!destination || !["kavero-managed", "google-drive"].includes(destination.providerId)) throw Error();
        try { await resolveSaveStorage(owner, admin, destination); }
        catch {
          return destination.providerId === "google-drive"
            ? "Reconnect the original Google account before deleting these files."
            : "Restore the original storage location before deleting these files.";
        }
      }
    }
    const result = await admin.rpc("tombstone_generation_save", { p_owner: owner, p_batch: batchId, p_image: imageId });
    if (result.error) {
      if (result.error.message === "gallery-image-used-in-canvas") {
        return linked;
      }
      if (result.error.message === "generation-save-not-found") return await claimLegacy();
      throw result.error;
    }
    if (files && (result.data as SaveOutput[] ?? []).some(row => row.lease_until && Date.parse(row.lease_until) > Date.now())) {
      return "The save was stopped. Wait for its current upload to finish, then retry deleting these files.";
    }
    return null;
  } catch { return "Deletion could not be prepared. Ask your instance administrator to check setup, then try again."; }
}
