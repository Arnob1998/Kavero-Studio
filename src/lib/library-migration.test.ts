// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
it("packages library reads in the fresh schema and both upgrade paths", () => {
  const filename = "202612120003_library_reads.sql";
  const migration = readFileSync("supabase/migrations/" + filename, "utf8").replaceAll("\r\n", "\n").trim();
  expect(readFileSync("supabase/schema.sql", "utf8").replaceAll("\r\n", "\n")).toContain(migration);
  for (const script of ["scripts/bootstrap-local-supabase.mjs", "scripts/bootstrap-compose-supabase.mjs"]) {
    expect(readFileSync(script, "utf8")).toContain(filename);
  }
});
