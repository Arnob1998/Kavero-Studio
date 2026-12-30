import { globSync, readFileSync } from "node:fs";
import ts from "typescript";

const writer = "src/modules/generation/services/generation-job-writes.ts";
for (const file of globSync("src/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}")) {
  if (file.replaceAll("\\", "/") === writer || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) continue;
  const source = readFileSync(file, "utf8");
  if (!source.includes("generation_jobs")) continue;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === "from" && node.arguments.length
      && ts.isStringLiteralLike(node.arguments[0]) && node.arguments[0].text === "generation_jobs") {
      const next = node.parent;
      if (!ts.isPropertyAccessExpression(next) || next.name.text !== "select") {
        const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
        console.error(file + ":" + (line + 1) + " Use " + writer + " for generation job writes.");
        process.exitCode = 1;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
