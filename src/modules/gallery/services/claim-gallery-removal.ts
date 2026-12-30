import { deleteStorageObjects } from "@/modules/storage/dispatch/storage-object-dispatch";
import { getRuntimeManagedStorageDispatchDependencies } from "@/modules/storage/managed/runtime";
import { deleteGoogleDriveGeneratedImageFiles } from "@/modules/storage/providers/google-drive/generated-image-storage";
import { resolveGeneratedImagesDeleteRefs, type GalleryDeleteStorageImage } from "../utils/gallery-delete-storage-refs";
import { prepareSaveDeletion } from "./prepare-save-deletion";

type Removal =
  | { kind: "image"; image: GalleryDeleteStorageImage }
  | {
      kind: "folder";
      generationId: string;
      images: GalleryDeleteStorageImage[];
      reload: () => Promise<GalleryDeleteStorageImage[] | null>;
    };

function conflict(error: string) {
  return { success: false, status: 409, error } as const;
}

const unsupported = "Storage cannot remove all files. Gallery records were kept.";

export async function claimRemovalAndDeleteFiles(userId: string, removal: Removal, deleteFiles: boolean) {
  let images = removal.kind === "image" ? [removal.image] : removal.images;
  let targets = deleteFiles ? resolveGeneratedImagesDeleteRefs(images) : null;
  if (targets?.unsupportedRefs.length) return conflict(unsupported);

  const error = await prepareSaveDeletion(
    userId,
    removal.kind === "folder" ? removal.generationId : null,
    removal.kind === "image" ? removal.image.id : null,
    deleteFiles,
  );
  if (error) return conflict(error);
  if (!targets) return { success: true, count: images.length } as const;

  // A final variant can land between the initial read and the claim.
  if (removal.kind === "folder") {
    const claimed = await removal.reload();
    if (!claimed?.length) return conflict("Could not confirm the files to remove. Refresh Gallery and try again.");
    images = claimed;
    targets = resolveGeneratedImagesDeleteRefs(images);
    if (targets.unsupportedRefs.length) return conflict(unsupported);
  }

  function failure(provider: "Google Drive" | "managed storage", detail: unknown) {
    console.error(`Unable to delete gallery ${removal.kind} files from ${provider}`, detail);
    const message = removal.kind === "image"
      ? `Unable to delete image from ${provider}. Gallery record was kept.`
      : `Unable to delete folder files from ${provider}. Gallery records were kept.`;
    return { success: false, status: 502, error: message } as const;
  }

  const { googleDriveFileIds, managedObjectRefs } = targets;
  if (googleDriveFileIds.length) {
    const driveAccountIds = images.flatMap(image =>
      [image.storage_ref, image.metadata_storage_ref].flatMap(value => {
        const ref = value as { providerId?: string; metadata?: { driveAccountId?: unknown } } | null;
        return ref?.providerId === "google-drive" && typeof ref.metadata?.driveAccountId === "string"
          ? [ref.metadata.driveAccountId] : [];
      }),
    );
    const drive = await deleteGoogleDriveGeneratedImageFiles({
      userId,
      fileIds: googleDriveFileIds,
      ...(driveAccountIds.length ? { driveAccountIds } : {}),
    });
    if (!drive.success) {
      if (drive.reason === "missing-token") {
        return { success: false, status: 502, error: "Unable to refresh Google Drive access. Reconnect Drive and try again." } as const;
      }
      if (drive.reason === "account-mismatch") {
        return conflict("Connect the Google account that originally saved these files before deleting them.");
      }
      return failure("Google Drive", drive.failures);
    }
  }

  if (managedObjectRefs.length) {
    const runtime = getRuntimeManagedStorageDispatchDependencies();
    if (!runtime.ok) return failure("managed storage", runtime.error);
    const managed = await deleteStorageObjects({ userId, refs: managedObjectRefs, dependencies: runtime.dependencies });
    if (!managed.ok || managed.unsupportedRefs.length) return failure("managed storage", managed);
  }

  return { success: true, count: images.length } as const;
}
