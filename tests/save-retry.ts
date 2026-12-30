import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";

export async function signInForGeneration(page: Page, email = process.env.KAVERO_E2E_EMAIL!) {
  await signIn(page, "/generate", email);
}

export async function signIn(page: Page, next: "/generate" | "/api/generation-saves", email = process.env.KAVERO_E2E_EMAIL!) {
  await page.goto("/auth/login?next=" + next);
  // The login effect focuses the heading once React owns the form.
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeFocused({ timeout: 30_000 });
  await page.locator("input[type=email]").fill(email);
  await page.locator("input[type=password]").fill(process.env.KAVERO_E2E_PASSWORD!);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(url => url.pathname === next);
}

async function verifyDownload(page: Page, original: string) {
  const focus = page.getByRole("button", { name: "Focus generated image 1" });
  await focus.hover();
  const link = page.getByRole("link", { name: "Download generated image 1" });
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const file = await download.path();
  expect((await readFile(file)).toString("base64")).toBe(original.split(",")[1]);
}

export async function verifySaveRetry(page: Page, queued: boolean, generate: () => Promise<void>,
  switchAccounts?: (draft: { batchId: string; original: string }) => Promise<void>) {
  const prompt = "Fixture interrupted save";
  await page.getByRole("textbox", { name: "Prompt", exact: true }).fill(prompt);
  let calls = 0;
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/api/generate")) calls++;
  });
  const downloadOnly = process.env.KAVERO_E2E_MISSING_RECEIPT === "1";
  let withheld: unknown;
  if (downloadOnly) {
    await page.route("**/api/generate", async route => {
      const response = await route.fetch({ maxRetries: 0 });
      const { saveRecovery, ...payload } = await response.json();
      withheld = saveRecovery;
      await route.fulfill({ response, json: payload });
    });
  }
  const receipt = page.waitForResponse("**/api/generate");
  await generate();
  const response = await receipt;
  expect(response.status()).toBe(queued ? 202 : 200);
  const initial = await response.json();
  const retry = page.getByRole("button", { name: "Retry save", exact: true });
  if (downloadOnly) {
    expect(initial.saveRecovery).toBeUndefined();
    expect(withheld).toMatchObject({ batchId: initial.submissionId });
  } else await expect(retry).toBeVisible({ timeout: 45_000 });

  const jobUrl = "/api/generation-jobs?id=" + initial.jobId;
  const readJob = async () => {
    const job = await page.request.get(jobUrl, { headers: { "X-Kavero-Owner": initial.owner } });
    expect(job.status()).toBe(200);
    return job.json();
  };
  const result = queued ? await readJob() : initial;
  const { ownerId, batchId, outputs } = downloadOnly ? withheld : result.saveRecovery;
  expect(outputs).toMatchObject([{ state: "failed" }]);
  const { imageId, outputId } = outputs[0];
  expect(result.images).toMatchObject([{ id: outputId }]);
  const original = result.images[0].dataUrl;
  expect(original).toMatch(/^data:image\/[^;]+;base64,.+/);

  // Wait for durable browser retention before discarding the synchronous response.
  const drafts = page.getByRole("combobox", { name: "Recover unsaved results" });
  if (!queued) await expect(drafts.locator(`option[value="${batchId}"]`)).toHaveCount(1);
  if (switchAccounts) await switchAccounts({ batchId, original });
  await page.reload();
  if (queued) {
    const queue = page.getByRole("complementary", { name: "Generation queue" });
    await queue.getByRole("button", { name: "Review", exact: true }).click();
  } else {
    await drafts.selectOption(batchId);
    if (downloadOnly) {
      await verifyDownload(page, original);
      await expect(retry).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Check status" }).click();
    await expect(page.getByText(/1 failed to save/)).toBeVisible();
    await expect(retry).toBeEnabled();
    await page.getByRole("button", { name: "Dismiss recovery notice" }).click();
    const history = page.getByRole("button", { name: /Recovery history/ });
    await expect(history).toBeVisible();
    await page.reload();
    await history.click();
    await expect(page.getByRole("button", { name: "Check status" })).toBeVisible();
    await drafts.selectOption(batchId);
  }
  await verifyDownload(page, original);
  if (process.env.KAVERO_E2E_FALSE_SUCCESS === "1") {
    await page.route("**/api/generation-saves/" + imageId, route =>
      route.request().method() === "POST"
        ? route.fulfill({ json: { save: { imageId, outputId, state: "saved" } } })
        : route.continue());
  }
  const saved = page.waitForResponse(r =>
    r.url().endsWith("/api/generation-saves/" + imageId) && r.request().method() === "POST");
  await retry.click();
  const confirmation = await saved;
  expect(confirmation.status()).toBe(200);
  expect((await confirmation.json()).save).toMatchObject({ imageId, outputId, state: "saved" });

  // A new context has no cached results, IndexedDB drafts or existing session.
  const fresh = await page.context().browser()!.newPage({ baseURL: new URL(page.url()).origin });
  try {
    await signInForGeneration(fresh);
    const history = await fresh.request.get("/api/generation-history?parent=" + encodeURIComponent(batchId), {
      headers: { "X-Kavero-Owner": ownerId },
    });
    expect(history.status()).toBe(200);
    expect((await history.json()).runs, "Fresh history must contain the saved image").toMatchObject([
      { historyId: batchId, images: [{ galleryId: imageId }] },
    ]);
    const image = await fresh.request.get("/api/gallery/images/" + imageId + "/content");
    expect(image.status()).toBe(200);
    expect((await image.body()).toString("base64")).toBe(original.split(",")[1]);
    const preview = await fresh.request.get("/api/gallery/images/" + imageId + "/content?preview=320");
    expect(preview.status()).toBe(200);
    expect(preview.headers()["content-type"]).toBe("image/webp");
    if (!queued) {
      await expect(fresh.getByRole("combobox", { name: "Recover unsaved results" })).toHaveCount(0);
      await expect(fresh.getByRole("button", { name: /Recovery history/ })).toHaveCount(0);
      await page.reload();
      await expect(page.getByText(/1 saved.*0 cancelled.*0 unconfirmed/)).toBeVisible();
    }
    expect(calls).toBe(switchAccounts ? 2 : 1);
    if (queued) expect((await readJob()).images).toMatchObject([{ galleryId: imageId, dataUrl: "" }]);
  } finally {
    await fresh.close();
  }
}
