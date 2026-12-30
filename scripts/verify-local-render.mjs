// Offline checks use a separate ledger and never install, activate or download a model.
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkInstalledRenderer, verifyLocalRender } from "./local-generation/capability.mjs";
import { readOnlyPackageSource } from "./local-generation/host/model-package.mjs";
import { acquireHostMutex } from "./local-generation/host/mutex.mjs";
import { canonical, validateManifest } from "./local-generation/install/manifest.mjs";
import { qwenResearchDelivery } from "./local-generation/install/qwen-delivery.mjs";
import { Ledger } from "./local-generation/ledger.mjs";
import { pngFixture } from "./local-generation/png-fixture.mjs";
import { assertVerifiedPackageUnchanged, inspectHost, verifyPackage } from "./local-generation/profile.mjs";

assert.equal(process.versions.node, "24.11.1", "Use the verified worker Node version");
const [mode, option, ...extra] = process.argv.slice(2);
const fixture = mode === "--fixture";
assert(!extra.length && (fixture ? !option || option === "--flat-output"
  : mode === "--q4-gpu" && option && path.isAbsolute(option)),
  "Use --fixture [--flat-output] or --q4-gpu <absolute installed version directory>");

async function checkFixture(ledger) {
  const hardware = { identity: { driver: "fixture" }, binding: "fixture", backendIndex: 0 };
  const render = () => pngFixture({ filter: option === "--flat-output" ? 0 : 1 });
  await verifyLocalRender(ledger.db, "fixture", hardware, render);
  await checkReceipt(ledger, "fixture", hardware);
  assert(!option, "Flat output incorrectly earned a receipt");
  return "fixture only, varied 512x512 PNG accepted, receipt reused";
}

async function checkReceipt(ledger, fingerprint, hardware) {
  await verifyLocalRender(ledger.db, fingerprint, hardware, () => {
    assert.fail("Validated render must leave reusable evidence in this fresh ledger");
  });
}

async function checkGPU(ledger, stateRoot, packageRoot) {
  const delivery = validateManifest(qwenResearchDelivery(), "internal-evaluation");
  const files = readOnlyPackageSource(packageRoot);
  const receipt = JSON.parse(await readFile(files.resolve(".receipt.json"), "utf8"));
  assert(canonical(receipt) === canonical({ schema: 1, manifest: delivery.hash,
    packageId: delivery.manifest.id, files: delivery.files }), "Installed Q4 receipt mismatch");
  const expected = new Set(delivery.files.map(file => file.path));
  expected.add(".receipt.json");
  for (const entry of await readdir(packageRoot, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const name = path.relative(packageRoot, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    assert(entry.isFile() && expected.delete(name), "Unexpected installed package entry");
  }
  assert.equal(expected.size, 0, "Missing installed package files");
  for (const file of delivery.files) {
    assert(await files.matches(file.path, file), "Installed file does not match the pinned delivery");
  }
  const fingerprint = await verifyPackage(packageRoot);
  console.log("Verified installed Q4 receipt and", delivery.files.length, "files");
  const hardware = await inspectHost(stateRoot, true, packageRoot);
  console.log("Verified Vulkan mapping and resources on", hardware.name);
  await checkInstalledRenderer(ledger, { stateRoot, packageRoot }, fingerprint, hardware);
  assertVerifiedPackageUnchanged(packageRoot);
  await checkReceipt(ledger, fingerprint, hardware);
  return "Q4 GPU, one validated 512x512 PNG, receipt reused";
}

const stateRoot = await mkdtemp(path.join(tmpdir(), "kavero-render-proof-"));
let result;
try {
  const ledger = new Ledger(path.join(stateRoot, "ledger.sqlite"));
  try {
    if (fixture) result = await checkFixture(ledger);
    else {
      const lock = await acquireHostMutex(path.resolve(option));
      try {
        result = await checkGPU(ledger, stateRoot, path.resolve(option));
        lock.assert();
      } finally { await lock.release(); }
    }
  } finally { ledger.close(); }
} finally { await rm(stateRoot, { recursive: true, force: true }); }
console.log("PASS local render", result);