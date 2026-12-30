// @vitest-environment node
import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

function fixture(onTestFinished, files, folder = "src") {
  const cwd = mkdtempSync(join(tmpdir(), "kavero-architecture-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  copyFileSync("tsconfig.json", join(cwd, "tsconfig.json"));
  for (const [name, source] of Object.entries(files)) {
    const path = join(cwd, folder, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  return (entry, ...args) => {
    const run = spawnSync(process.execPath, [resolve(entry), ...args], { cwd, encoding: "utf8" });
    if (run.error) throw run.error;
    return run;
  };
}

function violations(run, config) {
  const result = run("node_modules/dependency-cruiser/bin/dependency-cruiser.mjs",
    "src", "--config", resolve(config), "--no-ignore-known", "--output-type", "json");
  expect(result.stdout, result.stderr).toBeTruthy();
  const { summary } = JSON.parse(result.stdout);
  expect(result.status, result.stderr).toBe(0);
  expect(summary.error).toBe(summary.violations.length);
  return summary.violations.map(({ rule, from, to }) => [rule.name, from, to]);
}

it("rejects indirect client imports while allowing types and Server Actions", ({ onTestFinished }) => {
  const run = fixture(onTestFinished, {
    "app/(editor)/[id]/client.ts": '"use client"; export * from "@/lib/bridge";',
    "lib/bridge.ts": 'export const load = () => import("./supabase/admin"); export * from "@/modules/model-providers/server/runtime";',
    "lib/supabase/admin.ts": "export const admin = true;",
    "modules/model-providers/server/runtime.ts": "export const server = true; export type Profile = string;",
    "lib/action.ts": '"use server"; import { admin } from "./supabase/admin"; export async function ready() { return admin; }',
    "app/allowed.ts": '"use client"; export { ready } from "@/lib/action"; export type { Profile } from "@/modules/model-providers/server/runtime";',
  });
  const rule = "client-cannot-reach-server-credentials";
  const client = "src/app/(editor)/[id]/client.ts";
  expect(violations(run, ".dependency-cruiser.client.cjs").sort()).toEqual([
    [rule, client, "src/lib/supabase/admin.ts"],
    [rule, client, "src/modules/model-providers/server/runtime.ts"],
  ]);
}, 15000);

it("keeps the route and product import rules distinct from shared provider access", ({ onTestFinished }) => {
  const run = fixture(onTestFinished, {
    "app/page.ts": 'export * from "@/lib/hosted"; export * from "@/modules/model-providers/gateway-config";',
    "modules/model-providers/gateway-config.ts": "export const enabled = true;",
    "lib/cloud-telemetry/server.ts": "export const telemetry = true;",
    "lib/cloud-safety/policy.ts": "export const policy = true;",
    "lib/hosted.ts": `
      export * from "@/lib/cloud-safety/policy";
      export * from "@/lib/admin/authorization";
      export const metrics = () => import("./cloud-telemetry/server");
      export const browser = () => import("posthog-js");
      export const server = () => import("posthog-node");
    `,
    "modules/shared/navigation.ts": 'export * from "@/app/other";',
    "app/other.ts": "export const page = true;",
  });
  expect(violations(run, ".dependency-cruiser.cjs").sort()).toEqual([
    ["modules-do-not-import-routes", "src/modules/shared/navigation.ts", "src/app/other.ts"],
    ["studio-does-not-import-cloud-operations", "src/lib/hosted.ts", "src/lib/cloud-telemetry/server.ts"],
    ["studio-does-not-import-cloud-operations", "src/lib/hosted.ts", "src/lib/cloud-safety/policy.ts"],
    ["studio-does-not-import-cloud-operations", "src/lib/hosted.ts", "@/lib/admin/authorization"],
    ["studio-does-not-import-cloud-operations", "src/lib/hosted.ts", "posthog-js"],
    ["studio-does-not-import-cloud-operations", "src/lib/hosted.ts", "posthog-node"],
  ].sort());
}, 15000);

it("allows queue reads and owned writes and rejects a write outside the job module", ({ onTestFinished }) => {
  const run = fixture(onTestFinished, {
    "lib/read.ts": 'db.from("generation_jobs").select("state");',
    "modules/generation/services/generation-job-writes.ts": 'db.from("generation_jobs").update({ state: "saving" });',
    "lib/direct.ts": 'db.from("generation_jobs").update({ state: "saving" });',
  });
  const result = run("scripts/check-job-writes.mjs");
  expect(result.status).toBe(1);
  expect(result.stderr.trim().replaceAll("\\", "/").split("\n")).toEqual([
    expect.stringMatching(/^src\/lib\/direct\.ts:1 .*generation-job-writes\.ts/),
  ]);
}, 15000);

it("checks documented links and command names without running the examples", ({ onTestFinished }) => {
  const run = fixture(onTestFinished, {
    "package.json": JSON.stringify({ scripts: { verify: "exit 1" } }),
    "GLOSSARY.md": "# Save receipt",
    "README.md": [
      "[Valid](GLOSSARY.md#save-receipt)",
      "`pnpm run verify`",
      "[Missing](gone.md)",
      "[Unknown](GLOSSARY.md#unknown)",
      "`pnpm run missing`",
      "```sh",
      "pnpm.cmd missing:task",
      "node scripts/missing.mjs",
      "pnpm exec missing-tool",
      "```",
    ].join("\n"),
  }, ".");
  const result = run("scripts/check-docs.mjs");
  expect(result.status).toBe(1);
  expect(result.stderr.trim().split(/\r?\n/).map(line => line.split(" ")[0])).toEqual([
    "README.md:3", "README.md:4", "README.md:5", "README.md:7", "README.md:8", "README.md:9",
  ]);
});
