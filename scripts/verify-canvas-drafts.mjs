// Real browser IndexedDB proof on an intercepted test origin. No app or database.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import ts from "typescript";
import { chromium } from "@playwright/test";

const compiled = ts.transpileModule(readFileSync("src/modules/canvas/state/drafts.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
let checks = 0;
try {
  const context = await browser.newContext();
  await context.route("http://canvas-proof.test/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Canvas draft proof</title>" }));
  const page = await context.newPage();
  await page.goto("http://canvas-proof.test/");
  // Seed an installation predating owner-scoped drafts.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("kavero-canvas-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts", { keyPath: "key" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("drafts", "readwrite");
      tx.objectStore("drafts").put({ key: "design:page", canvasJson: "legacy-private" });
      tx.oncomplete = () => { db.close(); resolve(null); };
    };
  }));
  const install = async (tab) => tab.addScriptTag({ content: `var exports = {}; ${compiled}; window.drafts = exports;` });
  await install(page);
  const input = {
    ownerId: "owner-a", designId: "design", pageId: "page",
    baseUpdatedAt: "v1", baseDesignUpdatedAt: "d1", canvasJson: "A", width: 1080, height: 1080,
  };
  await page.evaluate((value) => window.drafts.saveCanvasDraft(value), input);
  await page.reload();
  await install(page);
  const read = (tab, owner = "owner-a") => tab.evaluate((account) => window.drafts.getCanvasDraft("design", "page", account), owner);
  assert.equal((await read(page)).canvasJson, "A"); checks++;
  assert.equal(await read(page, "owner-b"), undefined); checks++;
  const second = await context.newPage();
  await second.goto("http://canvas-proof.test/");
  await install(second);
  await second.evaluate((value) => window.drafts.saveCanvasDraft(value), { ...input, canvasJson: "B" });
  await page.evaluate(() => window.drafts.markCanvasDraftSynced("design", "page", "A", "owner-a", { previous: "v1", saved: "v2", acknowledge: false }));
  assert.equal((await read(second)).dirty, true); checks++;
  assert.equal((await read(second)).baseUpdatedAt, "v2"); checks++;
  await page.evaluate(() => window.drafts.advanceCanvasDraftDesignVersion("design", "owner-a", "d1", "d2"));
  assert.equal((await read(second)).baseDesignUpdatedAt, "d2"); checks++;
  await second.evaluate((value) => window.drafts.saveCanvasDraft(value), { ...input, writerId: "other-tab", canvasJson: "independent" });
  await page.evaluate(() => window.drafts.markCanvasDraftSynced("design", "page", "A", "owner-a"));
  assert.equal((await read(second)).dirty, true); checks++;
  await page.evaluate(() => window.drafts.markCanvasDraftSynced("design", "page", "B", "owner-a"));
  assert.equal((await read(second)).dirty, false); checks++;
  const separate = await second.evaluate(() => window.drafts.getCanvasDraft("design", "page", "owner-a", "other-tab"));
  assert.equal(separate.canvasJson, "independent"); checks++;
  assert.equal(separate.baseUpdatedAt, "v1"); checks++;
  assert.equal(separate.baseDesignUpdatedAt, "d1"); checks++;
  await page.evaluate(() => window.drafts.archiveCanvasDraftsForDesign("design", "owner-a", "other-tab"));
  const archived = await second.evaluate(() => window.drafts.getCanvasDraft("design", "page", "owner-a", "other-tab"));
  assert.equal(archived.canvasJson, "independent"); assert.equal(archived.dirty, false); checks++;
  await second.evaluate((value) => window.drafts.saveCanvasDraft(value), { ...input, ownerId: "owner-b", canvasJson: "other" });
  await page.evaluate(() => window.drafts.deleteCanvasDraftsForDesign("design", "owner-a"));
  assert.equal(await read(page), undefined); checks++;
  assert.equal((await read(second, "owner-b")).canvasJson, "other"); checks++;
  const legacy = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("kavero-canvas-drafts", 2);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("drafts", "readonly");
      const get = tx.objectStore("drafts").get("design:page");
      get.onsuccess = () => resolve(get.result.canvasJson);
      tx.oncomplete = () => db.close();
    };
  }));
  assert.equal(legacy, "legacy-private"); checks++;
  console.log(`PASS ${checks} real browser IndexedDB checks including reload, two tabs, owner isolation and legacy preservation.`);
} finally {
  await browser.close();
}
