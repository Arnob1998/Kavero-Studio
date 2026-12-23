import { expect, test, type Page } from "@playwright/test";

// Opt in only on an isolated deployment with a fixture image gateway and a disposable password account.
test.skip(process.env.KAVERO_E2E_FIXTURE !== "1" || process.env.KAVERO_E2E_QUEUE !== "1", "Requires an isolated generation fixture");
test.setTimeout(120_000);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function submit(page: Page, name: string) {
  await button(page, name).click();
  if (process.env.KAVERO_E2E_RECONNECT === "1") {
    await expect(page.getByRole("link", { name: "Reconnect first" })).toHaveAttribute("href", "/settings/storage", { timeout: 20000 });
    await button(page, "Generate anyway").click();
  } else if (process.env.KAVERO_E2E_DRIVE_WARNING === "1") {
    await button(page, "Generate anyway").click();
  }
}

test.beforeEach(async ({ page, baseURL }) => {
  expect(new URL(baseURL!).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
  await page.goto("/auth/login?next=/generate");
  await page.locator("input[type=email]").fill(process.env.KAVERO_E2E_EMAIL!);
  await page.locator("input[type=password]").fill(process.env.KAVERO_E2E_PASSWORD!);
  await page.locator("button[type=submit]").click();
  await page.waitForURL("**/generate");
  await expect(page.getByRole("group", { name: "Generation models" })).toContainText("Nano Banana", { timeout: 30000 });
  await page.getByRole("textbox", { name: "Prompt", exact: true }).fill("A teal poster");
  await button(page, "Images per run").click();
  await button(page, "1").click();
});

test("survives reload, deduplicates a receipt, and cancels a waiting job", async ({ page }) => {
  const submitted = page.waitForResponse("**/api/generate");
  await submit(page, "Generate");
  const response = await submitted;
  expect(response.status()).toBe(202);
  const { jobId, owner } = await response.json();
  const data = response.request().postDataJSON();
  const headers = { Prefer: "respond-async", "x-kavero-generation-owner": owner, "X-Kavero-Owner": owner };
  const queue = page.getByRole("complementary", { name: "Generation queue" });
  await queue.getByRole("button", { name: "Run in background" }).click();
  const duplicate = await page.request.post("/api/generate", { headers, data });
  expect((await duplicate.json()).jobId).toBe(jobId);
  const second = await page.request.post("/api/generate", { headers, data: { ...data, clientRunId: crypto.randomUUID() } });
  expect(second.status()).toBe(202);
  const stop = await page.request.delete("/api/generation-jobs?id=" + (await second.json()).jobId, { headers });
  expect((await stop.json()).state).toBe("cancelled");
  await page.reload();
  await expect(queue.getByText("Completed", { exact: true }).first()).toBeVisible({ timeout: 45000 });
  const result = await page.request.get("/api/generation-jobs?id=" + jobId, { headers });
  expect(result.ok()).toBe(true);
  const payload = await result.json();
  expect(payload.images[0].dataUrl).toBe("");
  expect(payload.images[0].galleryId).toBeTruthy();
  await queue.getByRole("button", { name: "Open", exact: true }).first().click();
  await expect(page.getByAltText("Generated variation 1")).toHaveAttribute("src", /^data:image/, { timeout: 15000 });
});

test("opens a foreground result automatically", async ({ page }) => {
  await submit(page, "Generate");
  await expect(page.getByAltText("Generated variation 1")).toHaveAttribute("src", /^data:image/, { timeout: 45000 });
});

test("recovers an unsaved output after reload and retries only the save", async ({ page }) => {
  test.skip(process.env.KAVERO_E2E_FAIL_SAVE !== "1", "Requires one failed Gallery insert for this prompt");
  await page.getByRole("textbox", { name: "Prompt", exact: true }).fill("Fixture interrupted save");
  let calls = 0;
  page.on("request", req => { if (req.url().endsWith("/api/generate")) calls++; });
  const receipt = page.waitForResponse("**/api/generate");
  await submit(page, "Generate");
  const { owner, jobId } = await (await receipt).json();
  const headers = { "X-Kavero-Owner": owner };
  await expect(page.getByText("Retry save", { exact: true }).first()).toBeVisible({ timeout: 45000 });
  await page.reload();
  const queue = page.getByRole("complementary", { name: "Generation queue" });
  await queue.getByRole("button", { name: "Review", exact: true }).first().click();
  const retry = page.waitForResponse(res => res.url().includes("/api/generation-saves/") && res.request().method() === "POST");
  await page.getByText("Retry save", { exact: true }).first().click();
  expect((await (await retry).json()).save.state).toBe("saved");
  const job = await page.request.get("/api/generation-jobs?id=" + jobId, { headers });
  expect((await job.json()).images[0].dataUrl).toBe("");
  expect(calls).toBe(1);
});
