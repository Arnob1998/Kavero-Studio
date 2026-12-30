// Exercise the production receipt store against disposable PostgREST and PostgreSQL.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { tsImport } from "tsx/esm/api";

const db = "kavero-probe-" + randomUUID();
const rest = db + "-rest";
const owner = randomUUID();
const password = randomUUID();
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", windowsHide: true }).trim();
const sql = (input) =>
  execFileSync("docker", ["exec", "-i", db, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres"], {
    input,
    encoding: "utf8",
    windowsHide: true,
  }).trim();

async function ready(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return;
    await delay(250);
  }
  throw Error("Disposable verification database did not start.");
}

const scope = {
  alias: "renderer",
  revision: "one",
  deployment: "fixture",
  gateway: "fixture",
  operation: "text-to-image",
  parameters: "one-image",
};
const cleanup = [];
const originalFetch = globalThis.fetch;
try {
  docker(
    "run",
    "--rm",
    "-d",
    "--name",
    db,
    "-p",
    "127.0.0.1::3000",
    "-e",
    "POSTGRES_PASSWORD=" + password,
    "postgres:17-alpine",
  );
  cleanup.push(db);
  await ready(() => {
    try {
      docker("exec", db, "pg_isready", "-h", "127.0.0.1", "-U", "postgres");
      return true;
    } catch {
      return false;
    }
  });
  sql(
    `create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    insert into auth.users values ('${owner}');` +
      readFileSync("supabase/migrations/202612270002_model_verifications.sql", "utf8"),
  );
  docker(
    "run",
    "--rm",
    "-d",
    "--name",
    rest,
    "--network",
    "container:" + db,
    "-e",
    "PGRST_DB_URI=postgres://postgres:" + password + "@127.0.0.1:5432/postgres",
    "-e",
    "PGRST_DB_ANON_ROLE=service_role",
    "postgrest/postgrest:v12.2.12",
  );
  cleanup.push(rest);
  const port = docker("port", db, "3000/tcp").match(/^127\.0\.0\.1:(\d+)$/)?.[1];
  assert(port);
  const origin = "http://127.0.0.1:" + port;
  await ready(async () => {
    try {
      return (await originalFetch(origin + "/model_verifications")).ok;
    } catch {
      return false;
    }
  });
  process.env.SUPABASE_INTERNAL_URL = origin;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "disposable-fixture";
  // This isolated fixture has no Supabase proxy. Forward only the test table to its REST port.
  globalThis.fetch = (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, "/rest/v1/model_verifications");
    return originalFetch(origin + "/model_verifications" + url.search, {
      ...init,
      headers: { "content-type": "application/json", prefer: new Headers(init.headers).get("prefer") ?? "" },
    });
  };
  const { receiptStore } = await tsImport(
    "../src/modules/model-providers/server/account-evidence.ts",
    import.meta.url,
  );
  const first = receiptStore(owner, scope);
  const second = receiptStore(owner, scope);
  const a = randomUUID(),
    b = randomUUID();
  await first.quote(a, 0.03);
  assert.equal(await first.consume(a, 0.03), true);
  assert.equal(await second.consume(a, 0.03), false, "replaying the first quote");
  await second.quote(b, 0.03);
  assert.equal(await second.consume(b, 0.03), false, "a fresh quote must not start overlapping work");
  const receipt = { version: 1, scope, output: "a".repeat(64) };
  assert.equal(await second.check(), false, "pending work must not grant evidence");
  await first.save(a, receipt);
  assert.equal(await second.check(), true, "a second connection can see the committed evidence");
  assert.equal(await second.consume(b, 0.03), false, "racing quote cannot replace committed evidence");

  const otherScope = { ...scope, parameters: "four-images" };
  const left = receiptStore(owner, otherScope);
  const right = receiptStore(owner, otherScope);
  const token = randomUUID();
  await left.quote(token, 0.12);
  const winners = await Promise.all([left.consume(token, 0.12), right.consume(token, 0.12)]);
  assert.deepEqual(winners.sort(), [false, true], "simultaneous confirmation has one winner");
  await right.release(randomUUID());
  assert.equal(await left.status(), "running", "a different attempt cannot release the winner");

  const realNow = Date.now;
  try {
    const future = realNow() + 301000;
    Date.now = () => future;
    await assert.rejects(left.save(token, { ...receipt, scope: otherScope }), /Unable to save evidence/);
    assert.equal(await right.status(), "unverified", "expired work can be reclaimed");
    const retry = randomUUID();
    await right.quote(retry, 0.12);
    assert.equal(await right.consume(retry, 0.12), true);
    await left.release(token);
    await assert.rejects(left.save(token, { ...receipt, scope: otherScope }), /Unable to save evidence/);
    assert.equal(await right.status(), "running", "late completions leave the new claim intact");
    await right.save(retry, { ...receipt, scope: otherScope });
    assert.equal(await left.check(), true);
    assert.equal(await first.check(), true, "recovery does not change the other profile");
  } finally {
    Date.now = realNow;
  }
  console.log(
    "PASS competing estimates, simultaneous confirmations, stale completion, recovery and profile isolation",
  );
} finally {
  globalThis.fetch = originalFetch;
  for (const name of cleanup.reverse()) docker("rm", "-f", name);
}
