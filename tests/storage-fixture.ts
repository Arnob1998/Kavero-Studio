import type { Page } from "@playwright/test";

export async function simulateDriveReconnect(page: Page) {
  await page.route("**/api/workspace/status", async route => {
    const response = await route.fetch();
    const status = await response.json();
    await route.fulfill({ response, json: { ...status, deploymentProfile: "cloud",
      storage: { ...status.storage, providerId: "google-drive" } } });
  });
  await page.route("**/api/google-drive/preflight", route => route.fulfill({ json: {
    canSave: false, connected: false, reconnectRequired: true, warning: "Reconnect Drive.", usage: { used: 0 },
  } }));
}
