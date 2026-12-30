import { workspaceStorageProvider } from "@/lib/deployment-profile";
import type { ManagedStorageEnv } from "@/modules/storage/managed/config";
import type { ManagedStorageBackend } from "@/modules/storage/managed/kavero-managed-storage";
import type { GenerationSaveRecovery } from "./save-contract";
import { persistDurableGeneratedImages } from "./save-service";

export type PersistGeneratedImage = {
  id: string;
  variant: number;
  mimeType: string;
  dataUrl: string;
  text?: string;
};

export type PersistGeneratedReferenceImage = {
  name?: string;
  mimeType: string;
  dataUrl: string;
};

export type PersistGeneratedImagesInput = {
  userId: string;
  destination?: import("./save-contract").SaveDestination | null;
  saveIdentity?: { batchId: string; imageIds: Record<string, string> };
  prompt: string;
  model: string;
  modelLabel: string;
  images: PersistGeneratedImage[];
  text: string;
  settings: Record<string, unknown>;
  referenceImages: PersistGeneratedReferenceImage[];
};

export type GeneratedImageStorageProviderId = "google-drive" | "kavero-managed";

export type GeneratedImageStorageProviderSelection =
  | { providerId: GeneratedImageStorageProviderId; invalidProviderId?: undefined }
  | { providerId: "google-drive"; invalidProviderId: string };

export type PersistGeneratedImagesResult = {
  saved: number;
  warning: string | null;
  storageLabel: string;
  generationId: string | null;
  generatedImageIds: string[];
  recovery?: GenerationSaveRecovery;
};

export type GeneratedImageStorageEnv = ManagedStorageEnv & {
  KAVERO_STORAGE_PROVIDER?: string | undefined;
} & Record<string, string | undefined>;

export type PersistGeneratedImagesDependencies = {
  env?: GeneratedImageStorageEnv;
  managedBackend?: ManagedStorageBackend;
};

export function getGeneratedImageStorageProviderFromEnv(
  env: GeneratedImageStorageEnv = process.env as GeneratedImageStorageEnv,
): GeneratedImageStorageProviderSelection {
  const rawProviderId = workspaceStorageProvider(env);
  if (!rawProviderId || rawProviderId === "google-drive") {
    return { providerId: "google-drive" };
  }

  if (rawProviderId === "kavero-managed") {
    return { providerId: "kavero-managed" };
  }

  return { providerId: "google-drive", invalidProviderId: rawProviderId };
}

export async function persistGeneratedImages(input: PersistGeneratedImagesInput, dependencies: PersistGeneratedImagesDependencies = {}): Promise<PersistGeneratedImagesResult> {
  const selection = getGeneratedImageStorageProviderFromEnv(dependencies.env);
  if (selection.invalidProviderId) console.warn(`Invalid storage provider "${selection.invalidProviderId}"; using Google Drive.`);
  return persistDurableGeneratedImages(input, { ...dependencies, env: { ...(dependencies.env ?? process.env), KAVERO_STORAGE_PROVIDER: selection.providerId } });
}
export async function persistGeneratedImagesToDrive(input: PersistGeneratedImagesInput): Promise<PersistGeneratedImagesResult> {
  return persistGeneratedImages(input, { env: { ...process.env, KAVERO_STORAGE_PROVIDER: "google-drive" } });
}
