// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
it("packages the generated-save contract in the fresh schema and both upgrade paths", () => {
  const filename = "202612130001_generation_save_contract.sql";
  const migration = readFileSync("supabase/migrations/" + filename, "utf8").replaceAll("\r\n", "\n").trim();
  expect(readFileSync("supabase/schema.sql", "utf8").replaceAll("\r\n", "\n")).toContain(migration);
  for (const script of ["scripts/bootstrap-local-supabase.mjs", "scripts/bootstrap-compose-supabase.mjs"]) expect(readFileSync(script, "utf8")).toContain(filename);
});

it("ships the provider multi-output compatibility migration", () => {
  const filename = "202612130002_generation_save_variants.sql";
  const migration = readFileSync("supabase/migrations/" + filename, "utf8").replaceAll("\r\n", "\n").trim();
  expect(readFileSync("supabase/schema.sql", "utf8").replaceAll("\r\n", "\n")).toContain(migration);
  for (const script of ["scripts/bootstrap-local-supabase.mjs", "scripts/bootstrap-compose-supabase.mjs"]) expect(readFileSync(script,"utf8")).toContain(filename);
});

it("packages durable submission tracking after its save dependencies in schema and both upgrades", () => {
  const filename = "202612130003_generation_submissions.sql";
  const migration = readFileSync("supabase/migrations/" + filename, "utf8").replaceAll("\r\n", "\n").trim();
  const schema = readFileSync("supabase/schema.sql", "utf8").replaceAll("\r\n", "\n");
  expect(schema).toContain(migration);
  expect(schema.indexOf(migration)).toBeGreaterThan(schema.indexOf("create table if not exists public.generation_save_outputs"));
  for (const script of ["scripts/bootstrap-local-supabase.mjs", "scripts/bootstrap-compose-supabase.mjs"]) expect(readFileSync(script,"utf8")).toContain(filename);
});

it("packages atomic prompt recovery claims in fresh and upgraded installations", () => {
  const filename = "202612130006_prompt_recovery_claim.sql";
  const migration = readFileSync("supabase/migrations/" + filename, "utf8").replaceAll("\r\n", "\n").trim();
  expect(readFileSync("supabase/schema.sql", "utf8").replaceAll("\r\n", "\n")).toContain(migration);
  for (const script of ["scripts/bootstrap-local-supabase.mjs", "scripts/bootstrap-compose-supabase.mjs"]) {
    expect(readFileSync(script, "utf8")).toContain(filename);
  }
});

it("installs the private verification receipt table on fresh and upgraded installations", () => {
  const filename = "202612270002_model_verifications.sql";
  const migration = readFileSync("supabase/migrations/" + filename,"utf8").replaceAll("\r\n","\n").trim();
  const schema = readFileSync("supabase/schema.sql","utf8").replaceAll("\r\n","\n");
  expect(schema.includes(migration)).toBe(true);
  for (const script of ["scripts/bootstrap-local-supabase.mjs","scripts/bootstrap-compose-supabase.mjs"]) {
    expect(readFileSync(script,"utf8").includes(filename)).toBe(true);
  }
});
