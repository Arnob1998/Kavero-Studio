import { expect, test, type Page } from "@playwright/test";
import { signInForGeneration, verifySaveRetry } from "./save-retry";

const picker = (page: Page) => page.getByRole("combobox", { name: "Recover unsaved results" });

async function owner(page: Page) {
  const response = await page.request.get("/api/generation-saves", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  return (await response.json()).ownerId;
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Open account menu" }).click();
  const item = page.getByRole("menuitem", { name: "Sign out" });
  await expect(item).toBeVisible();
  await item.click({ timeout: 5000 });
  await page.waitForURL(url => url.pathname !== "/generate", { waitUntil: "commit", timeout: 30000 });
  const status = await page.request.get("/api/generation-saves", { maxRedirects: 0 });
  expect(status.status(), "Sign-out must block recovery access").toBe(401);
}

async function generateOne(page: Page) {
  await expect(page.getByRole("group", { name: "Generation models" })).toContainText("Nano Banana", { timeout: 30000 });
  await page.getByRole("button", { name: "Images per run" }).click();
  await page.getByRole("button", { name: "1", exact: true }).click();
  await page.getByRole("button", { name: "Generate", exact: true }).click();
}

test("recovers only the returning account's result in a shared browser", async ({ page, baseURL }) => {
  test.skip(process.env.KAVERO_E2E_FIXTURE !== "1" || !process.env.KAVERO_E2E_ACCOUNTS, "Disposable accounts only");
  test.setTimeout(180_000);
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await signInForGeneration(page);
  const first = await owner(page);
  expect(first).toBeTruthy();
  await verifySaveRetry(page, false, () => generateOne(page), async ({ batchId, original }) => {
    await signOut(page);
    await signInForGeneration(page, process.env.KAVERO_E2E_ACCOUNTS);
    const second = await owner(page);
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    await expect(page.getByRole("group", { name: "Generation models" })).toContainText("Nano Banana", { timeout: 30000 });
    await expect(picker(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retry save", exact: true })).toHaveCount(0);
    const prompt = "Second account draft";
    await page.getByRole("textbox", { name: "Prompt", exact: true }).fill(prompt);
    const receipt = page.waitForResponse("**/api/generate");
    await generateOne(page);
    const response = await receipt;
    expect(response.status()).toBe(200);
    const result = await response.json();
    expect(result.saveRecovery.ownerId).toBe(second);
    expect(result.saveRecovery.outputs).toMatchObject([{ state: "failed" }]);
    expect(result.images[0].dataUrl === original).toBe(false);
    await expect(picker(page).getByRole("option", { name: prompt })).toHaveCount(1);
    await expect(picker(page).locator('option:not([value=""])')).toHaveCount(1);
    await page.reload();
    await expect(picker(page).getByRole("option", { name: prompt })).toHaveCount(1);
    await expect(picker(page).locator('option[value="' + batchId + '"]')).toHaveCount(0);
    await expect(picker(page).locator('option:not([value=""])')).toHaveCount(1);
    await signOut(page);
    await signInForGeneration(page);
    expect(await owner(page)).toBe(first);
    await expect(picker(page).locator('option[value="' + batchId + '"]'),
      "Returning owner must recover the original draft").toHaveCount(1, { timeout: 15000 });
    await expect(picker(page).locator('option:not([value=""])')).toHaveCount(1);
  });
});
