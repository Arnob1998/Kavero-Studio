import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "vite";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--stale-draft")) {
  throw Error("Usage: node scripts/verify-canvas-edit.mjs [--stale-draft]");
}
const staleDraft = args.includes("--stale-draft");

const bundle = await build({
  configFile: false,
  logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  build: {
    write: false,
    rollupOptions: {
      input: resolve("scripts/canvas-edit-fixture.mjs"),
      output: { format: "iife", inlineDynamicImports: true },
    },
  },
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const origin = "https://canvas.invalid/";
  await page.route("**/*", route => route.request().url() === origin
    ? route.fulfill({ contentType: "text/html", body: "<main></main>" })
    : route.abort());
  await page.goto(origin);
  for (const stage of ["edit", "reload"]) {
    if (stage === "reload") await page.reload();
    await page.addScriptTag({ content: bundle.output[0].code });
    const evidence = await page.evaluate(options => window.verifyEdit(options), { stage, staleDraft });
    if (stage === "edit") {
      assert.deepEqual(evidence, ["horizontal", "vertical", "horizontal", "vertical"],
        "PNG must reflect rotation, undo and redo");
    } else {
      assert.deepEqual(evidence, ["vertical"], "Reloaded PNG must retain the redone rotation");
    }
  }
  console.log("PASS Canvas rotation, undo, redo, IndexedDB reload and 2x PNG pixels");
} finally {
  await browser.close();
}
