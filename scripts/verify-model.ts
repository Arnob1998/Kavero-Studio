import { createInterface } from "node:readline/promises";
import { probeManaged } from "../src/modules/generation/services/managed-probe";
import { probeInput, verificationTarget } from "../src/modules/model-providers/server/probe-input";

async function main() {
  const [alias, operation, estimate, size, aspectRatio, count = "1", references = "", background] =
    process.argv.slice(2);
  const parsed = probeInput.safeParse({
    alias,
    operation,
    imageSize: size === "default" ? undefined : size,
    aspectRatio,
    count: Number(count),
    types: references ? references.split(",").map((format) => "image/" + format) : [],
    background,
  });
  if (!parsed.success) {
    throw Error(
      "Usage: pnpm verify:model <alias> plan|text-to-image|canvas|segment-plan|auto-segment <total estimated USD> [size] [ratio] [count] [png,jpeg,...] [background]",
    );
  }
  const target = verificationTarget(parsed.data);
  const receipt = await probeManaged(target, Number(estimate), async (scope, cost) => {
    console.error("Maximum gateway requests", target.operation === "plan" ? 1 : target.settings.count, scope);
    console.error("Estimated cost USD", cost, "(operator estimate, actual charges may vary)");
    if (!process.stdin.isTTY) return false;
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return (await prompt.question("Type VERIFY to spend this amount and run the check > ")) === "VERIFY";
    } finally {
      prompt.close();
    }
  });
  console.log(JSON.stringify([receipt]));
}
main().catch((error) => {
  console.error(
    error instanceof Error && /^(Usage:|No compatible|A positive cost)/.test(error.message)
      ? error.message
      : "Verification was inconclusive. No receipt issued.",
  );
  process.exitCode = 1;
});
