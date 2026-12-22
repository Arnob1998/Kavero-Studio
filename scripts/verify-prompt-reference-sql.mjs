// Focused SQL regression test with disposable tables. Never reads app env files.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const name = "kavero-prompt-proof-" + randomUUID().slice(0, 8);
const owner = randomUUID(), other = randomUUID(), legacy = randomUUID();
let created = false, checks = 0;
function docker(args, input) {
  const result = spawnSync("docker", args, { input, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Docker command failed.");
  return result.stdout.trim();
}
const sql = (input) => docker(["exec", "-i", name, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], input);
const check = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
function connection(input, onLocked) {
  const child = spawn("docker", ["exec", "-i", name, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], { windowsHide: true });
  let out = "", error = "";
  child.stdout.on("data", (chunk) => { out += chunk; if (out.includes("locked")) onLocked?.(); });
  child.stderr.on("data", (chunk) => { error += chunk; });
  child.stdin.end(input);
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(out.trim()) : reject(new Error(error)));
  });
}
try {
  docker(["run", "--rm", "--network", "none", "-d", "--name", name,
    "-e", "POSTGRES_PASSWORD=" + randomUUID(), "postgres:17-alpine"]);
  created = true;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (spawnSync("docker", ["exec", name, "pg_isready", "-U", "postgres"], { windowsHide: true, stdio: "ignore" }).status === 0) { ready = true; break; }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error("Test PostgreSQL did not become ready.");
  sql(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    insert into auth.users values('${owner}'),('${other}');
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table public.prompt_templates(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,
      name text default 'Prompt', reference_images jsonb not null default '[]');
    grant select,insert,update,delete on public.prompt_templates to authenticated;
    insert into public.prompt_templates(id,user_id,reference_images) values('${legacy}','${owner}','[{"dataUrl":"legacy-inline"}]');
  `);
  const migration = readFileSync("supabase/migrations/202612120002_prompt_reference_storage.sql", "utf8");
  sql(migration); sql(migration); checks++;
  const recoveryMigration = readFileSync("supabase/migrations/202612130006_prompt_recovery_claim.sql", "utf8");
  sql(recoveryMigration); sql(recoveryMigration);
  const pending = randomUUID(), lease = randomUUID();
  sql(`insert into public.prompt_reference_files(id,user_id,name,mime_type,size_bytes,state) values('${pending}','${owner}','pending.png','image/png',3,'uploading');`);
  check(sql(`select public.claim_prompt_reference_recovery('${other}','${pending}','${lease}') is null;`), "t");
  check(sql(`set role service_role; select public.claim_prompt_reference_recovery('${owner}','${pending}','${lease}');`), pending);
  check(sql(`select public.claim_prompt_reference_recovery('${owner}','${pending}','${randomUUID()}') is null;`), "t");
  sql(`update public.prompt_reference_files set lease_until=now()-interval '1 second' where id='${pending}';`);
  check(sql(`select public.claim_prompt_reference_recovery('${owner}','${pending}','${randomUUID()}');`), pending);
  assert.throws(() => sql(`set role authenticated;select public.claim_prompt_reference_recovery('${owner}','${pending}','${lease}');`), /permission denied/); checks++;
  sql(`update public.prompt_reference_files set state='deleting',lease_until=null where id='${pending}';`);
  check(sql(`select public.claim_prompt_reference_recovery('${owner}','${pending}','${randomUUID()}') is null;`), "t");
  sql(`delete from public.prompt_reference_files where id='${pending}';`);

  check(sql(`select reference_images->0->>'dataUrl' from public.prompt_templates where id='${legacy}';`), "legacy-inline");
  sql(`update public.prompt_templates set name='Edited text' where id='${legacy}';`);
  check(sql(`select reference_images->0->>'dataUrl' from public.prompt_templates where id='${legacy}';`), "legacy-inline");
  assert.throws(() => sql(`insert into public.prompt_templates values('${randomUUID()}','${owner}','Prompt','[{"dataUrl":"new-inline"}]');`), /inline-prompt-reference-write/); checks++;
  const makeFile = (actor = owner) => {
    const id = randomUUID();
    sql(`insert into public.prompt_reference_files(id,user_id,name,mime_type,size_bytes,state,storage_ref)
      values('${id}','${actor}','ref.png','image/png',3,'available','{"providerId":"kavero-managed","objectKey":"unique"}');`);
    return id;
  };
  const reference = (id) => JSON.stringify([{ assetId: id, src: "/api/prompt-references/" + id, name: "ref.png", mimeType: "image/png", size: 3 }]);
  const insert = (prompt, id, actor = owner) => `insert into public.prompt_templates(id,user_id,reference_images) values('${prompt}','${actor}','${reference(id)}');`;
  const claim = () => JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(f)),'[]') from public.claim_unused_prompt_references('${owner}') f;`));
  const id = makeFile(), first = randomUUID(), second = randomUUID();
  sql(insert(first, id)); sql(insert(second, id));
  check(sql(`select count(*) from public.prompt_reference_links where reference_id='${id}';`), "2");
  assert.throws(() => sql(insert(randomUUID(), id, other)), /unavailable-prompt-reference/); checks++;
  sql(`delete from public.prompt_templates where id='${first}'; update public.prompt_reference_files set unreferenced_at=now()-interval '2 days' where id='${id}';`);
  check(claim(), []);
  sql(`delete from public.prompt_templates where id='${second}';`);
  check(claim(), []);
  sql(`update public.prompt_reference_files set unreferenced_at=now()-interval '2 days' where id='${id}';`);
  const claimed = claim();
  check(claimed.length, 1);
  assert.throws(() => sql(insert(randomUUID(), id)), /unavailable-prompt-reference/); checks++;
  sql(`select public.finish_prompt_reference_cleanup('${owner}','${id}','${claimed[0].cleanup_token}',false);`);
  check(sql(`select state from public.prompt_reference_files where id='${id}';`), "deleting");
  sql(`update public.prompt_reference_files set lease_until=now()-interval '1 second' where id='${id}';`);
  const retry = claim();
  assert.notEqual(retry[0].cleanup_token, claimed[0].cleanup_token); checks++;
  sql(`select public.finish_prompt_reference_cleanup('${owner}','${id}','${claimed[0].cleanup_token}',true);`);
  check(sql(`select count(*) from public.prompt_reference_files where id='${id}';`), "1");
  sql(`select public.finish_prompt_reference_cleanup('${owner}','${id}','${retry[0].cleanup_token}',true);`);
  check(sql(`select count(*) from public.prompt_reference_files where id='${id}';`), "0");
  const racing = makeFile(), prompt = randomUUID();
  sql(`update public.prompt_reference_files set unreferenced_at=now()-interval '2 days' where id='${racing}';`);
  let signal;
  const locked = new Promise((resolve) => { signal = resolve; });
  const binding = connection(`begin; ${insert(prompt, racing)} select 'locked'; select pg_sleep(1); commit;`, signal);
  await Promise.race([locked, binding.then(() => { throw new Error("Binding lock acknowledgement missing."); })]);
  check(claim(), []);
  await binding;
  check(claim(), []);
  assert.throws(() => sql("set role authenticated; select * from public.prompt_reference_files;"), /permission denied/); checks++;
  assert.throws(() => sql(`set role authenticated; select public.claim_unused_prompt_references('${owner}');`), /permission denied/); checks++;
  check(sql("select public from storage.buckets where id='kavero-prompt-references';"), "f");
  const unknown = randomUUID();
  sql(`insert into public.prompt_reference_files(id,user_id,name,mime_type,size_bytes,created_at,unreferenced_at)
    values('${unknown}','${owner}','unknown.png','image/png',3,now()-interval '2 days',now()-interval '2 days');`);
  check(claim(), []);
  console.log(`PASS ${checks} isolated prompt SQL checks including legacy preservation, shared ownership, cleanup leases and concurrent binding.`);
} finally {
  if (created) docker(["rm", "-f", name]);
}
