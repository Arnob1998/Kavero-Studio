import type { DeploymentProfile } from "@/lib/deployment-profile";

export type CanvasAccessPolicyStatus = {
  authenticated: boolean;
  deploymentProfile?: DeploymentProfile | string | null;
  storage?: { providerId: string };
  drive: {
    connected: boolean;
    reconnectRequired: boolean;
  };
};

export type CanvasAccessPolicyDecision = {
  allowed: boolean;
  title: string;
  description: string;
  actionHref: string;
  actionLabel: string;
};

export function getCanvasAccessPolicyDecision(
  status: CanvasAccessPolicyStatus,
): CanvasAccessPolicyDecision {
  const managed = status.storage ? status.storage.providerId === "kavero-managed" : status.deploymentProfile === "local-first";
  const allowed = status.authenticated && (managed || status.drive.connected);

  if (allowed) {
    return {
      allowed,
      title: "",
      description: "",
      actionHref: "",
      actionLabel: "",
    };
  }

  if (!status.authenticated) {
    return {
      allowed,
      title: "Sign in to use Canvas",
      description: "Canvas projects are attached to your workspace and require an account.",
      actionHref: "/auth/login?next=/canvas",
      actionLabel: "Sign in",
    };
  }

  return {
    allowed,
    title: status.drive.reconnectRequired ? "Reconnect storage" : "Connect storage",
    description: "Connect storage to save images and design assets for your canvas.",
    actionHref: "/settings/storage?next=%2Fcanvas",
    actionLabel: status.drive.reconnectRequired ? "Reconnect storage" : "Connect storage",
  };
}
