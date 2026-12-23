import { StorageButton } from "@/app/settings/storage/storage-dialog";
import { storageSettingsUrl } from "@/modules/storage/connection";
import { userStorageProvider } from "@/modules/storage/preference";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink, FolderLock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { brand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

import { GalleryShell } from "@/modules/gallery/components/gallery-shell";
import { GalleryPagination } from "@/modules/gallery/components/gallery-pagination";
import { EmptyState } from "@/modules/gallery/components/empty-state";
import { GalleryGenerationActions } from "@/modules/gallery/components/gallery-generation-actions";
import { GalleryCard } from "@/modules/gallery/components/gallery-card";
import { GenerationFolderCard } from "@/modules/gallery/components/generation-folder-card";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `Gallery | ${brand.name}`,
  description: "Browse your saved generated image history.",
};

import type { GalleryFolder, GalleryImage, GalleryRun } from "@/modules/gallery/types";
import { getGalleryFolders } from "@/modules/gallery/utils/gallery-folders";
import { getGalleryData } from "@/modules/gallery/persistence/get-gallery-data";

export default async function GalleryPage({
  searchParams,
}: {
  searchParams?: Promise<{ generation?: string; page?: string }>;
}) {
  const params = await searchParams;
  const selectedGenerationId = params?.generation;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const managed = userStorageProvider(user) === "kavero-managed";
  if (!user) {
    return (
      <GalleryShell>
        <EmptyState
          title="Sign in to open Gallery"
          description="Your generated image history is attached to your account."
          actionHref="/auth/login?next=/gallery"
          actionLabel="Sign in"
        />
      </GalleryShell>
    );
  }

  const query = new URLSearchParams();
  if (params?.page) query.set("page", params.page);
  if (selectedGenerationId) query.set("generation", selectedGenerationId);
  const next = query.size ? "/gallery?" + query : "/gallery";
  const history = await getGalleryData(supabase, user.id, {
    page: params?.page, generationId: selectedGenerationId,
  }).catch(() => null);
  if (!history) return <GalleryShell>
    <EmptyState title="Couldn’t load Gallery history" description="Try loading your saved generations again." actionHref={next} actionLabel="Retry loading history" />
  </GalleryShell>;
  const { connection, runs, generationCount, page, totalPages, storageError } = history;
  const reconnect = connection?.status === "reconnect_required" || connection?.folder_status === "missing";
  const needsStorage = !storageError && (reconnect || (!managed && connection?.status !== "active"));

  const folders = getGalleryFolders(runs);
  const selectedFolder = selectedGenerationId
    ? folders.find((folder) => folder.id === selectedGenerationId)
    : null;
  const visibleImages = selectedFolder?.images ?? [];
  const usedGenerations = generationCount ?? folders.length;
  const storageLabel = "Saved work";
  const galleryDescription = "Browse saved images, prompts and settings.";
  const emptyDescription = "Generate an image to see it here with its prompt and settings.";

  return (
    <GalleryShell>
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0">
          {selectedFolder ? (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Link
                className="inline-flex h-8 items-center gap-2 rounded-lg px-2 text-[13px] font-semibold text-white/54 transition hover:bg-white/[0.07] hover:text-white"
                href="/gallery"
              >
                <ArrowLeft size={15} />
                Back
              </Link>
              <span className="inline-flex h-8 items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.045] px-3 text-[12px] font-medium text-white/50">
                <FolderLock size={13} />
                {storageLabel}
              </span>
            </div>
          ) : null}
          {!selectedFolder ? (
            <div className="mb-3 inline-flex h-8 items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.045] px-3 text-[12px] font-medium text-white/50">
              <FolderLock size={13} />
              {storageLabel}
            </div>
          ) : null}
          {selectedFolder ? (
            <h1 className="m-0 text-[clamp(42px,6vw,86px)] font-light leading-none tracking-normal text-white">
              Prompt
            </h1>
          ) : (
            <h1 className="m-0 text-[clamp(42px,6vw,86px)] font-light leading-none tracking-normal text-white">
              Gallery
            </h1>
          )}
          <div className="mt-4 max-w-[820px]">
            <p className="m-0 text-[14px] font-medium leading-6 text-white/50">
              {selectedFolder ? selectedFolder.prompt : galleryDescription}
            </p>
            <p className="m-0 mt-3 text-[12px] font-semibold text-white/36">
              {usedGenerations} saved generation{usedGenerations === 1 ? "" : "s"}.
            </p>
          </div>
        </div>
        <Button asChild variant="secondary" className="h-11 rounded-xl">
          <Link href={storageSettingsUrl(next)}>
            Storage settings
            <ExternalLink size={15} />
          </Link>
        </Button>
      </div>

      {storageError || needsStorage ? (
        <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border-button-default bg-background-secondary-default p-4">
          <p className="text-body-regular text-text-secondary">{storageError ? "Couldn’t check Google Drive. Your history is still available."
            : reconnect ? "Reconnect the original Google account to access its files." : "Connect storage to save new images."}</p>
          {storageError ? <a className="text-body-medium text-text-primary underline" href={next}>Retry storage check</a>
            : <StorageButton next={next} reconnect={reconnect} label={reconnect ? "Reconnect storage" : "Connect storage"} />}
        </div>
      ) : null}
      {selectedGenerationId && !selectedFolder ? (
        <EmptyState title="Generation not found" description="This generation is unavailable or has been removed." actionHref="/gallery" actionLabel="Back to Gallery" />
      ) : folders.length === 0 && (storageError || needsStorage) ? null : folders.length === 0 ? (
        <EmptyState
          title="No saved generations yet"
          description={emptyDescription}
          actionHref="/generate"
          actionLabel="Generate"
        />
      ) : selectedFolder ? (
        <>
          <div className="mb-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-end">
            <GalleryGenerationActions generationId={selectedFolder.id} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {visibleImages.map((image) => (
              <GalleryCard key={image.id} image={image} folder={selectedFolder} />
            ))}
          </div>
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {folders.map((folder) => (
            <GenerationFolderCard key={folder.id} folder={folder} />
          ))}
        </div>
      )}
      {!selectedGenerationId ? <GalleryPagination page={page} totalPages={totalPages} /> : null}
    </GalleryShell>
  );
}
