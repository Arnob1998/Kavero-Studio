import { expect, test, type Page } from "@playwright/test";
import { verifySaveRetry } from "./save-retry";

// Opt in only on an isolated deployment with a fixture image gateway and a disposable password account.
test.skip(process.env.KAVERO_E2E_FIXTURE !== "1" || process.env.KAVERO_E2E_QUEUE === "1", "Requires an isolated generation fixture");
test.setTimeout(120_000);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function submit(page: Page, name: string) {
  await button(page, name).click();
  if (process.env.KAVERO_E2E_RECONNECT === "1") {
    await expect(button(page, "Reconnect first")).toBeEnabled({ timeout: 20000 });
    await button(page, "Generate anyway").click();
  }
}

test.beforeEach(async ({ page, baseURL }) => {
  expect(new URL(baseURL!).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
  await page.goto("/auth/login?next=/generate");
  await page.locator("input[type=email]").fill(process.env.KAVERO_E2E_EMAIL!);
  await page.locator("input[type=password]").fill(process.env.KAVERO_E2E_PASSWORD!);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(url => url.pathname === "/generate");
  await expect(page.getByRole("group", { name: "Generation models" })).toContainText("Nano Banana", { timeout: 30000 });
  await page.getByRole("textbox", { name: "Prompt", exact: true }).fill("A teal poster");
  await button(page, "Images per run").click();
  await button(page, "1").click();
});

test("reconnects storage in another tab and preserves the Generate draft", async ({ page, context }) => {
  test.skip(process.env.KAVERO_E2E_STORAGE !== "1", "Requires the disposable storage fixture");
  const prompt = page.getByRole("textbox", { name: "Prompt", exact: true });
  await prompt.fill("Preserve this unsent sketch");
  const originalUrl = page.url();
  let generations = 0;
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/api/generate")) generations++;
  });
  await page.route("**/api/workspace/status", async route => {
    const response = await route.fetch();
    const status = await response.json();
    await route.fulfill({ response, json: { ...status, deploymentProfile: "cloud",
      storage: { ...status.storage, providerId: "google-drive" } } });
  });
  await page.route("**/api/google-drive/preflight", route => route.fulfill({ json: {
    canSave: false, connected: false, reconnectRequired: true, warning: "Reconnect Drive.", usage: { used: 0 },
  } }));
  await context.route("**/api/google-drive/connect**", route => route.fulfill({
    contentType: "text/plain", body: "Local authorization fixture",
  }));
  await button(page, "Generate").click();
  await button(page, "Reconnect first").click({ timeout: 20000 });
  const link = page.getByRole("link", { name: "Continue with Google" });
  await expect(link).toHaveAttribute("href", "/api/google-drive/connect?next=%2Fsettings%2Fstorage");
  const [tab] = await Promise.all([context.waitForEvent("page"), link.click()]);
  try {
    await expect(tab.getByText("Local authorization fixture")).toBeVisible();
    expect(await tab.evaluate(() => window.opener === null)).toBe(true);
  } finally { await tab.close(); }
  await expect(page).toHaveURL(originalUrl);
  await expect(prompt).toHaveValue("Preserve this unsent sketch");
  await expect(button(page, "Generate")).toBeEnabled();
  expect(generations).toBe(0);
});

test("saves a variation and reopens its editable Canvas design", async ({ page }) => {
  let edited = "";
  let imageId = "";
  let batchId = "";
  let ownerId = "";
  let uploads = 0;
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/api/canvas/assets")) uploads++;
  });
  for (const name of ["Generate", "Edit image"]) {
    if (name === "Edit image") {
      await button(page, "Focus generated image 1").hover();
      await button(page, "Create variation of image 1").click();
      await page.getByRole("textbox", { name: "Describe the image edit" }).fill("Use a dark background");
    }
    const generated = page.waitForResponse("**/api/generate");
    await submit(page, name);
    const result = await (await generated).json();
    expect(result.saveRecovery?.outputs).toMatchObject([{ state: "saved" }]);
    edited = result.images[0].dataUrl;
    imageId = result.saveRecovery.outputs[0].imageId;
    batchId = result.saveRecovery.batchId;
    ownerId = result.saveRecovery.ownerId;
    await expect(page.getByAltText("Generated variation 1")).toHaveAttribute("src", edited);
  }
  await expect(button(page, "Open iteration 2")).toBeVisible();
  await page.reload();
  const history = await page.request.get("/api/generation-history", { headers: { "X-Kavero-Owner": ownerId } });
  expect(history.ok()).toBe(true);
  const { owner, runs } = await history.json();
  const variation = runs.find((run: { historyId: string }) => run.historyId === batchId);
  expect(variation.parentRunId).toBeTruthy();
  const source = await page.request.get("/api/generation-history?parent=" + encodeURIComponent(variation.parentRunId), {
    headers: { "X-Kavero-Owner": owner },
  });
  expect(source.ok()).toBe(true);
  expect((await source.json()).runs).toMatchObject([{ id: variation.parentRunId }]);
  await page.getByRole("button", { name: /Use a dark background/ }).first().click();
  await expect(page.getByAltText("Generated variation 1")).toHaveAttribute("src", edited);
  await button(page, "Focus generated image 1").click();
  await expect(button(page, "Open iteration 1")).toBeVisible();
  const popup = page.waitForEvent("popup");
  await button(page, "Open in Canvas").click();
  const canvas = await popup;
  await canvas.waitForURL("**/design/*");
  await canvas.getByText("Variation 1", { exact: true }).first().dblclick();
  await canvas.locator("input:focus").fill("Saved poster");
  // The editor may flush a page snapshot before it sends the rename.
  const saved = canvas.waitForResponse(r => r.request().method() === "PUT" &&
    r.url().includes("/canvas/api/designs/") && r.request().postDataJSON()?.name === "Saved poster");
  await canvas.keyboard.press("Enter");
  expect((await saved).ok()).toBe(true);
  expect(uploads).toBe(0);
  const asset = canvas.waitForResponse("**/api/gallery/images/" + imageId + "/content");
  await canvas.reload();
  await expect(canvas.getByText("Saved poster", { exact: true }).first()).toBeVisible();
  const image = await asset;
  expect(image.ok()).toBe(true);
  // Chrome can evict the first image response during editor hydration.
  const stored = await canvas.request.get(image.url());
  expect(stored.ok()).toBe(true);
  expect((await stored.body()).toString("base64")).toBe(edited.split(",")[1]);
  await expect(canvas.locator("canvas").first()).toBeVisible();
  for (const path of [imageId, "generations/" + batchId]) {
    const deletion = await page.request.delete("/api/gallery/" + path + "?files=delete");
    expect(deletion.status()).toBe(409);
    expect((await deletion.json()).error).toMatch(/Canvas/);
  }
  expect((await canvas.request.get(image.url())).ok()).toBe(true);
  await page.goto("/gallery");
  await expect(page.getByText("Use a dark background", { exact: true }).first()).toBeVisible({ timeout: 15000 });
});

test("recovers a lost generation response after reload without submitting twice", async ({ page }) => {
  let calls = 0;
  let original = "";
  await page.route("**/api/generate", async route => {
    if (++calls > 1) return route.abort();
    const response = await route.fetch({ maxRetries: 0 });
    const result = await response.json();
    expect(result.saveRecovery?.outputs).toMatchObject([{ state: "saved" }]);
    original = result.images[0].dataUrl;
    await route.abort("failed");
  });
  const interrupted = page.waitForEvent("requestfailed", r => r.url().endsWith("/api/generate"));
  await submit(page, "Generate");
  await interrupted;
  await page.reload();
  await button(page, "Check status").click();
  await button(page, "Open saved images").click();
  await expect(page.getByAltText("Generated variation 1")).toHaveAttribute("src", original, { timeout: 20000 });
  expect(calls).toBe(1);
});

test("recovers a failed synchronous save after reload without regenerating", async ({ page }) => {
  test.skip(process.env.KAVERO_E2E_FAIL_SAVE !== "1", "Requires one failed Gallery insert for this prompt");
  await verifySaveRetry(page, false, () => submit(page, "Generate"));
});
