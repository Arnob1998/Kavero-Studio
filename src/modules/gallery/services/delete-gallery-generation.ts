import type { SupabaseClient } from "@supabase/supabase-js";
import { claimRemovalAndDeleteFiles } from "./claim-gallery-removal";

export type DeleteGalleryGenerationResult =
  | { success: false; status: number; error: string }
  | { success: true; removed: boolean; removedRecords: number; driveFilesDeleted: boolean };

export async function deleteGalleryGeneration(
  supabase: SupabaseClient,
  userId: string,
  generationId: string,
  deleteFiles: boolean
): Promise<DeleteGalleryGenerationResult> {
  const loadImages = () => supabase
    .from("generated_images")
    .select(
      "id, drive_file_id, drive_file_name, drive_web_view_link, drive_metadata_file_id, drive_status, storage_provider, storage_kind, storage_status, storage_ref, metadata_storage_ref",
    )
    .eq("generation_id", generationId)
    .eq("user_id", userId);
  const { data: images, error: imageError } = await loadImages();

  if (imageError) {
    console.error("Unable to load gallery generation for deletion", imageError);
    return { success: false, status: 500, error: "Unable to load gallery folder." };
  }

  if (!images?.length) {
    return { success: false, status: 404, error: "Not found" };
  }

  const removal = await claimRemovalAndDeleteFiles(userId, {
    kind: "folder",
    generationId,
    images,
    reload: async () => {
      const { data, error } = await loadImages();
      return error ? null : data;
    },
  }, deleteFiles);
  if (!removal.success) return removal;

  const { error: deleteError } = await supabase
    .from("generation_runs")
    .delete()
    .eq("id", generationId)
    .eq("user_id", userId);

  if (deleteError) {
    console.error("Unable to delete gallery generation rows", deleteError);
    return { success: false, status: 500, error: "Unable to remove gallery folder." };
  }

  return {
    success: true,
    removed: true,
    removedRecords: removal.count,
    driveFilesDeleted: deleteFiles,
  };
}
