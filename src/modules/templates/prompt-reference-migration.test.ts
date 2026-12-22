// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("prompt reference migration packaging", () => {
  it("includes the same migration in fresh schema and both upgrade paths", () => {
    const filename = "202612120002_prompt_reference_storage.sql";
    const migration = readFileSync("supabase/migrations/" + filename, "utf8").replaceAll("\r\n", "\n").trim();
    const schema = readFileSync("supabase/schema.sql", "utf8").replaceAll("\r\n", "\n").trim();
    expect(schema).toContain(migration);
    for (const script of ["scripts/bootstrap-local-supabase.mjs", "scripts/bootstrap-compose-supabase.mjs"]) {
      expect(readFileSync(script, "utf8")).toContain(filename);
    }
  });
});
