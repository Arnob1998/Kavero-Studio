import type { SupabaseClient } from "@supabase/supabase-js";
import { claimRemovalAndDeleteFiles } from "./claim-gallery-removal";

export type DeleteGalleryImageResult =
  | { success: false; status: number; error: string }
  | { success: true; removed: boolean; driveFilesDeleted: boolean };

export async function deleteGalleryImage(
  supabase: SupabaseClient,
  userId: string,
  imageId: string,
  deleteFiles: boolean
): Promise<DeleteGalleryImageResult> {
  const { data: image, error: imageError } = await supabase
    .from("generated_images")
    .select(
      "id, drive_file_id, drive_file_name, drive_web_view_link, drive_metadata_file_id, drive_status, storage_provider, storage_kind, storage_status, storage_ref, metadata_storage_ref",
    )
    .eq("id", imageId)
    .eq("user_id", userId)
    .maybeSingle();

  if (imageError) {
    console.error("Unable to load gallery image for deletion", imageError);
    return { success: false, status: 500, error: "Unable to load gallery image." };
  }

  if (!image) {
    return { success: false, status: 404, error: "Not found" };
  }

  const removal = await claimRemovalAndDeleteFiles(userId, { kind: "image", image }, deleteFiles);
  if (!removal.success) return removal;

  const { error: deleteError } = await supabase
    .from("generated_images")
    .delete()
    .eq("id", image.id)
    .eq("user_id", userId);

  if (deleteError) {
    console.error("Unable to delete gallery image row", deleteError);
    return { success: false, status: 500, error: "Unable to remove gallery image." };
  }

  return { success: true, removed: true, driveFilesDeleted: deleteFiles };
}
