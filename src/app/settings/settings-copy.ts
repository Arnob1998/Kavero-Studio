import {
  type DeploymentProfile,
  isLocalFirstDeploymentProfile,
  resolveDeploymentProfile,
} from "@/lib/deployment-profile";

export type SettingsCopy = {
  deploymentProfile: DeploymentProfile;
  overviewDescription: string;
  storageStat: {
    value: string;
    helper: string;
  };
  storageQuickActionLabel: string;
  storagePageDescription: string;
  storagePanel: {
    title: string;
    description: string;
    badge: string;
    details: Array<{
      label: string;
      value: string;
    }>;
    summaryTitle: string;
    summaryDescription: string;
  };
};

export function getSettingsCopy(profile?: string | null, managed?: boolean): SettingsCopy {
  const deploymentProfile = resolveDeploymentProfile(profile);

  if (managed ?? isLocalFirstDeploymentProfile(deploymentProfile)) {
    return {
      deploymentProfile,
      overviewDescription:
        "Manage your profile, workspace preferences, API access, and Kavero storage.",
      storageStat: {
        value: "Kavero",
        helper: "Managed storage",
      },
      storageQuickActionLabel: "Review storage",
      storagePageDescription:
        "Review the managed Kavero storage path used by generation, Gallery, and canvas workflows.",
      storagePanel: {
        title: "Kavero storage",
        description:
          "Your workspace saves files through the configured managed storage backend.",
        badge: "Managed",
        details: [
          { label: "Provider", value: "kavero-managed" },
          { label: "Backend", value: "Configured by your administrator" },
          { label: "Scope", value: "Workspace storage" },
        ],
        summaryTitle: "Managed storage",
        summaryDescription:
          "Generated images, Gallery history, and canvas assets use Kavero storage for core workflows. Google Drive is not required for this profile.",
      },
    };
  }

  return {
    deploymentProfile,
    overviewDescription:
      "Manage your profile, workspace preferences, API access, and connected storage.",
    storageStat: {
      value: "Storage",
      helper: "Connected storage",
    },
    storageQuickActionLabel: "Connect storage",
    storagePageDescription:
      "Choose where your images and design assets are saved, and manage your storage connections.",
    storagePanel: {
      title: "Connected storage",
      description:
        "Connect a provider to keep your images and design assets in your storage account.",
      badge: "Connected",
      details: [],
      summaryTitle: "Gallery storage",
      summaryDescription: "Saved generations are listed in Gallery.",
    },
  };
}
