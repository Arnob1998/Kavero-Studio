import { expect, test, type Locator, type Page } from "@playwright/test";
import { simulateDriveReconnect } from "./storage-fixture";

test.skip(process.env.KAVERO_E2E_FIXTURE !== "1" || process.env.KAVERO_E2E_UI !== "1", "Disposable UI fixture only");
test.setTimeout(120_000);

async function navigateTo(page: Page, target: Locator, dialog?: Locator, key = "Tab") {
  await expect(target).toBeVisible();
  for (let step = 0; step < 60; step++) {
    if (await target.evaluate(element => element === document.activeElement)) break;
    await page.keyboard.press(key);
    if (dialog) {
      expect(await dialog.evaluate(el => el.contains(document.activeElement)), "Tab must stay in the dialog").toBe(true);
    }
  }
  await expect(target, "Control must be reachable by " + key).toBeFocused();
  await expect(target).toBeInViewport();
}

async function checkFocusLoop(page: Page, dialog: Locator, target: Locator) {
  await expect.poll(() => dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await navigateTo(page, target, dialog);
  for (const key of ["Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    expect(await dialog.evaluate(el => el.contains(document.activeElement)), "Focus must remain in the dialog").toBe(true);
    await navigateTo(page, target, dialog, key);
  }
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1366, height: 768 }]) {
  test("keyboard access at " + viewport.width, async ({ page, baseURL }) => {
    expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
    await page.setViewportSize(viewport);
    await page.goto("/auth/login?next=/generate");
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeFocused({ timeout: 30000 });
    await navigateTo(page, page.getByRole("textbox", { name: /^Email/ }));
    await page.keyboard.insertText(process.env.KAVERO_E2E_EMAIL!);
    await navigateTo(page, page.getByLabel(/^Password/));
    await page.keyboard.insertText(process.env.KAVERO_E2E_PASSWORD!);
    await navigateTo(page, page.getByRole("button", { name: "Sign in", exact: true }));
    await page.keyboard.press("Enter");
    await page.waitForURL(url => url.pathname === "/generate");
    await expect(page.getByRole("group", { name: "Generation models" })).toContainText("Nano Banana", { timeout: 30000 });

    const account = page.getByRole("button", { name: "Open account menu" });
    await navigateTo(page, account);
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await navigateTo(page, menu.getByRole("menuitem", { name: "Sign out" }), undefined, "ArrowDown");
    if (process.env.KAVERO_E2E_FALSE_SUCCESS === "1") {
      await page.evaluate(() => window.addEventListener("keydown", event => event.stopImmediatePropagation(),
        { capture: true, once: true }));
    }
    await page.keyboard.press("Escape");
    await expect(menu, "Escape must close the account menu").toBeHidden();
    await expect(account).toBeFocused();

    let submissions = 0;
    page.on("request", request => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/generate") submissions++;
    });
    await simulateDriveReconnect(page);
    const prompt = page.getByRole("textbox", { name: "Prompt", exact: true });
    await navigateTo(page, prompt);
    await page.keyboard.insertText("Preserve my keyboard draft");
    const generate = page.getByRole("button", { name: "Generate", exact: true });
    await navigateTo(page, generate);
    await page.keyboard.press("Enter");
    const warning = page.getByRole("dialog", { name: "Drive save unavailable" });
    await expect(warning, "Storage warning must be a named dialog").toBeVisible({ timeout: 15000 });
    const reconnect = warning.getByRole("button", { name: "Reconnect first" });
    await checkFocusLoop(page, warning, reconnect);
    await page.keyboard.press("Enter");
    const connect = page.getByRole("dialog", { name: "Reconnect Google Drive" });
    await expect(connect).toBeVisible();
    await checkFocusLoop(page, connect, connect.getByRole("link", { name: "Continue with Google" }));
    await page.keyboard.press("Escape");
    await expect(connect).toBeHidden();
    await expect(reconnect).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(warning).toBeHidden();
    await expect(generate).toBeFocused();
    await expect(prompt).toHaveValue("Preserve my keyboard draft");
    expect(submissions, "Dismissing storage dialogs must not submit generation").toBe(0);
  });
}
