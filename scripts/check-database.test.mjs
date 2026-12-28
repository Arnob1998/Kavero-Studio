// @vitest-environment node
import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const savePass =
  "PASS 151 isolated save/submission SQL checks, including real dispatch races, immutable receipts, atomic publication, Canvas link races, owner removal and late save rejection.";
const racePass =
  "PASS competing estimates, simultaneous confirmations, stale completion, recovery and profile isolation";

function fixture(onTestFinished) {
  const dir = mkdtempSync(join(tmpdir(), "database-check-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(new URL("./check-database.mjs", import.meta.url), join(dir, "check-database.mjs"));
  const summary = join(dir, "summary.md");
  return (save, race = racePass, exit = 0) => {
    writeFileSync(
      join(dir, "verify-generation-save-sql.mjs"),
      `console.log(${JSON.stringify(save)}); process.exitCode = ${exit};`,
    );
    writeFileSync(
      join(dir, "verify-model-races.mjs"),
      `console.log("started races"); console.log(${JSON.stringify(race)});`,
    );
    const result = spawnSync(process.execPath, ["check-database.mjs"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
    });
    return { status: result.status, log: result.stdout, summary: readFileSync(summary, "utf8") };
  };
}

it("stops on a silent skip and proposes the failed check without copying raw output", ({
  onTestFinished,
}) => {
  const run = fixture(onTestFinished);
  const result = run("fixture-only detail");
  expect(result.status).toBe(1);
  expect(result.log).not.toContain("started races");
  expect(result.summary).toContain("Missing evidence");
  expect(result.summary).toContain("verify-generation-save-sql.mjs");
  expect(result.summary).not.toContain("fixture-only detail");
  expect(result.summary).not.toContain("Verified");
});

it("stops on a failed process even if it printed a pass before cleanup failed", ({ onTestFinished }) => {
  const result = fixture(onTestFinished)(savePass, racePass, 1);
  expect(result.status).toBe(1);
  expect(result.summary).toContain("Failed");
  expect(result.log).not.toContain("started races");
});

it("requires model race evidence on every run and recovers when it returns", ({ onTestFinished }) => {
  const run = fixture(onTestFinished);
  const incomplete = run(savePass, "PASS unrelated check");
  expect(incomplete.status).toBe(1);
  expect(incomplete.summary).toContain("verify-model-races.mjs");
  expect(incomplete.summary).not.toContain("Verified");
  const recovered = run(savePass);
  expect(recovered.status).toBe(0);
  expect(recovered.summary).toContain("Verified");
  expect(recovered.summary).toContain("model verification");
});
