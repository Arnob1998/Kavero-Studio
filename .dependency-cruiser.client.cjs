const { globSync, readFileSync } = require("node:fs");
const ts = require("typescript");
const { options } = require("./.dependency-cruiser.cjs");

const tests = new RegExp(options.exclude.path);
const clients = [];
const actions = [];
for (const file of globSync("src/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}")) {
  if (tests.test(file)) continue;
  const source = readFileSync(file, "utf8");
  if (!source.includes("use client") && !source.includes("use server")) continue;
  const path = file.replaceAll("\\", "/").replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
  for (const statement of ts.createSourceFile(file, source, ts.ScriptTarget.Latest).statements) {
    if (!ts.isPrologueDirective(statement)) break;
    if (statement.expression.text === "use client") clients.push(path);
    if (statement.expression.text === "use server") actions.push(path);
  }
}
if (!clients.length) throw new Error("No Next.js client entries found. Check the source paths.");

module.exports = {
  forbidden: [
    {
      name: "client-cannot-reach-server-credentials",
      severity: "error",
      comment: "Use a server endpoint for model access and admin operations. Import shared types with import type.",
      from: { path: "^(?:" + clients.join("|") + ")$" },
      to: { path: "^src/(lib/supabase/admin\\.ts$|modules/model-providers/server/)", reachable: true },
    },
  ],
  // Next.js replaces file-level Server Actions with remote calls in the client graph.
  // The main dependency check still follows those files.
  options: {
    ...options,
    exclude: { path: [options.exclude.path, ...actions.map(path => "^" + path + "$")] },
  },
};
