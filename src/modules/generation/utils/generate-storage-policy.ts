import type {
  DrivePreflightResponse,
  GateDialog,
  WorkspaceStatusResponse,
} from "@/modules/generation/types";

export type EnsureGenerateStorageReadyInput = {
  workspaceStatus: WorkspaceStatusResponse | null;
  loadDrivePreflight: () => Promise<DrivePreflightResponse | null>;
  openGateDialog: (dialog: GateDialog) => Promise<boolean>;
};

export async function ensureGenerateStorageReady({
  workspaceStatus,
  loadDrivePreflight,
  openGateDialog,
}: EnsureGenerateStorageReadyInput) {
  if (workspaceStatus?.storage?.providerId === "kavero-managed" || (!workspaceStatus?.storage && workspaceStatus?.deploymentProfile === "local-first")) {
    return ensureManagedStorageReady({ workspaceStatus, openGateDialog });
  }

  return ensureDriveStorageReady({ loadDrivePreflight, openGateDialog });
}

async function ensureDriveStorageReady({
  loadDrivePreflight,
  openGateDialog,
}: Pick<EnsureGenerateStorageReadyInput, "loadDrivePreflight" | "openGateDialog">) {
  try {
    const preflight = await loadDrivePreflight();
    if (!preflight || (!preflight.canSave && !preflight.warning)) throw Error("Storage check unavailable");
    if (preflight.canSave) return true;

    return openGateDialog({
      title: "Drive save unavailable",
      description: `${preflight.warning} You can still generate, but download images you want to keep.`,
      confirmLabel: "Generate anyway",
      cancelLabel: preflight.reconnectRequired ? "Reconnect first" : preflight.connected ? "Cancel" : "Connect storage",
      cancelHref: preflight.reconnectRequired || !preflight.connected ? "/settings/storage" : undefined,
      variant: "warning",
      icon: preflight.reconnectRequired ? "drive" : "warning",
    });
  } catch {
    return openGateDialog({
      title: "Storage check unavailable",
      description:
        "Kavero could not check Google Drive storage before generation. You can still generate, but download images you want to keep.",
      confirmLabel: "Generate anyway",
      cancelLabel: "Cancel",
      variant: "warning",
      icon: "warning",
    });
  }
}

async function ensureManagedStorageReady({
  workspaceStatus,
  openGateDialog,
}: Pick<EnsureGenerateStorageReadyInput, "workspaceStatus" | "openGateDialog">) {
  const storageMissing = workspaceStatus?.workspace?.missing.includes("storage") ?? false;
  const storageReady = workspaceStatus?.storage?.ready === true;

  if (!storageMissing && storageReady) return true;

  return openGateDialog({
    title: "Kavero storage unavailable",
    description: `${workspaceStatus?.storage?.warning ?? "Kavero storage is not ready."} You can still generate, but download images you want to keep.`,
    confirmLabel: "Generate anyway",
    cancelLabel: "Cancel",
    variant: "warning",
    icon: "warning",
  });
}
