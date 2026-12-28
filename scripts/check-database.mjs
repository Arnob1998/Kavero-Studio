import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const checks = [
  {
    name: "Gallery save and submission",
    script: "verify-generation-save-sql.mjs",
    evidence: /^PASS (\d+) isolated save\/submission SQL checks,/m,
    minimum: 151,
    proposal:
      "Check Docker startup and the first failing migration or save assertion. Reproduce the failing transition before editing persistence.",
  },
  {
    name: "Personal model verification",
    script: "verify-model-races.mjs",
    evidence:
      /^PASS competing estimates, simultaneous confirmations, stale completion, recovery and profile isolation\r?$/m,
    proposal:
      "Check Docker and PostgREST readiness, then inspect the first failed claim, release or save assertion. Preserve consent and expiry checks.",
  },
];

function report(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + "\n\n");
}

report("### Database verification");
for (const check of checks) {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(check.script, import.meta.url))], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  process.stdout.write(result.stdout ?? "");
  const match = check.evidence.exec(result.stdout ?? "");
  const failed = result.status !== 0;
  if (failed || !match || (check.minimum && Number(match[1]) < check.minimum)) {
    report(
      (failed ? "**Failed**" : "**Missing evidence**") +
        " for " +
        check.name +
        ". Stopped. " +
        check.proposal +
        " Rerun `node scripts/" +
        check.script +
        "`, then `pnpm run check:database`.",
    );
    process.exitCode = 1;
    break;
  }
  report("- " + check.name + " passed" + (match[1] ? " (" + match[1] + " checks)" : ""));
}
if (!process.exitCode) report("**Verified** against disposable databases.");
