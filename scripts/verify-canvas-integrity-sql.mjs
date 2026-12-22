// Disposable PostgreSQL proof. No application env, database or published port.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const name = "kavero-pd1-proof-" + randomUUID().slice(0, 8);
const image = process.argv[2] || "postgres:17-alpine";
function docker(args, input) {
  const result = spawnSync("docker", args, { input, encoding: "utf8", windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Docker command failed.");
  return result.stdout.trim();
}
const sql = (text) => docker(["exec", "-i", name, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], text);
function concurrent(text, started) {
  const child = spawn("docker", ["exec", "-i", name, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], { windowsHide: true });
  let output = "", error = "";
  child.stdout.on("data", (chunk) => { output += chunk; if (output.includes("locked")) started?.(); });
  child.stderr.on("data", (chunk) => { error += chunk; });
  child.stdin.end(text);
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(output.trim()) : reject(new Error(error)));
  });
}
const owner = randomUUID(), other = randomUUID(), design = randomUUID();
let checks = 0, created = false;
try {
  docker(["run", "--rm", "--network", "none", "-d", "--name", name,
    "-e", "POSTGRES_PASSWORD=" + randomUUID(), "-e", "POSTGRES_USER=postgres", "-e", "POSTGRES_DB=postgres", image]);
  created = true;
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    const status = spawnSync("docker", ["exec", name, "pg_isready", "-U", "postgres"], { windowsHide: true, stdio: "ignore" });
    if (status.status === 0) { ready = true; break; }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error("Disposable PostgreSQL did not become ready.");
  sql(`
    do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
      if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
    end $$;
    create table public.canvas_designs(id uuid primary key, user_id uuid not null,
      canvas_json text default '{}' constraint canvas_designs_canvas_json_size check(octet_length(canvas_json)<=256000), updated_at timestamptz not null default now());
    create table public.canvas_pages(id uuid primary key default gen_random_uuid(), user_id uuid not null,
      design_id uuid not null references public.canvas_designs(id) on delete cascade,
      title text not null check(length(title)<=80), canvas_json text default '{}' constraint canvas_pages_canvas_json_size check(octet_length(canvas_json)<=256000),
      metadata jsonb default '{}', sort_order integer not null check(sort_order>=0),
      created_at timestamptz default now(), updated_at timestamptz not null default now());
    create table public.canvas_templates(canvas_json text constraint canvas_templates_canvas_json_size check(octet_length(canvas_json)<=256000));
    insert into public.canvas_templates values ('legacy');
    grant select,delete on public.canvas_designs,public.canvas_pages to authenticated;
    insert into public.canvas_designs(id,user_id) values('${design}','${owner}');
  `);
  const migration = readFileSync("supabase/migrations/202612120001_canvas_integrity.sql", "utf8");
  sql(migration); sql(migration); checks++;
  // Reproduce the legacy full-schema trigger: old isolated fixtures omitted it.
  sql(`create function public.touch_canvas_design_from_page() returns trigger language plpgsql as $$
    begin update public.canvas_designs set updated_at=now() where id=coalesce(new.design_id,old.design_id); return coalesce(new,old); end $$;
    create trigger canvas_pages_touch_design after insert or update or delete on public.canvas_pages
    for each row execute function public.touch_canvas_design_from_page();`);
  const independent = readFileSync("supabase/migrations/202612130004_canvas_parent_revision.sql", "utf8");
  sql(independent); sql(independent); checks++;
  const capacity = readFileSync("supabase/migrations/202612130005_canvas_capacity.sql", "utf8");
  sql(capacity); sql(capacity); checks++;
  assert.equal(sql('select canvas_json from public.canvas_templates;'), 'legacy'); checks++;
  const initialDesignRevision = sql(`select updated_at from public.canvas_designs where id='${design}';`);
  const mutate = (action, page = null, payload = {}, actor = owner) =>
    JSON.parse(sql(`select public.mutate_canvas_pages('${actor}','${design}','${action}',${page ? "'" + page + "'" : "null"},'${JSON.stringify(payload).replaceAll("'", "''")}'::jsonb);`));
  const first = mutate("create", null, { title: "x".repeat(80) });
  for (const table of ['canvas_designs', 'canvas_pages', 'canvas_templates']) {
    sql(`begin; update public.${table} set canvas_json=repeat('x',2097152); rollback;`); checks++;
    assert.throws(() => sql(`begin; update public.${table} set canvas_json=repeat('é',1048577); rollback;`), /canvas_json_size/); checks++;
  }
  const second = mutate("create");
  assert.equal(second.sort_order, 1); checks++;
  const copy = mutate("duplicate", first.id, { canvas_json: '{"latest":true}' });
  assert.equal(copy.title.length, 80); assert.equal(copy.canvas_json, '{"latest":true}'); checks++;
  assert.equal(mutate("create", null, {}, other).error, "not-found"); checks++;
  const before = sql("select json_agg(row(id,sort_order) order by sort_order) from public.canvas_pages;");
  assert.throws(() => mutate("create", null, { after_sort_order: 0, title: "x".repeat(81) }));
  assert.equal(sql("select json_agg(row(id,sort_order) order by sort_order) from public.canvas_pages;"), before); checks++;
  assert.throws(() => sql(`set role authenticated; select public.mutate_canvas_pages('${owner}','${design}','create');`), /permission denied/i); checks++;
  mutate("delete", copy.id);
  let signal;
  const locked = new Promise((resolve) => { signal = resolve; });
  const deleting = concurrent(`begin; select public.mutate_canvas_pages('${owner}','${design}','delete','${first.id}'); select 'locked'; select pg_sleep(1); commit;`, signal);
  await locked;
  const losing = concurrent(`select public.mutate_canvas_pages('${owner}','${design}','delete','${second.id}');`);
  await deleting;
  assert.equal(JSON.parse(await losing).error, "last-page"); checks++;
  assert.equal(sql("select count(*) from public.canvas_pages;"), "1"); checks++;
  assert.throws(() => sql("set role authenticated; delete from public.canvas_pages;"), /Cannot delete the last page/); checks++;
  const baseline = sql(`select updated_at from public.canvas_pages where id='${second.id}';`);
  const update = (value) => `update public.canvas_pages set canvas_json='${value}' where id='${second.id}' and user_id='${owner}' and updated_at='${baseline}' returning id;`;
  const writes = await Promise.all([concurrent(update("A")), concurrent(update("B"))]);
  assert.equal(writes.filter(Boolean).length, 1); checks++;
  assert.notEqual(sql(`select updated_at from public.canvas_pages where id='${second.id}';`), baseline); checks++;
  assert.equal(sql(`select updated_at from public.canvas_designs where id='${design}';`), initialDesignRevision); checks++;
  const designBaseline = sql(`select updated_at from public.canvas_designs where id='${design}';`);
  const mirror = (value) => `update public.canvas_designs set canvas_json='${value}' where id='${design}' and updated_at='${designBaseline}' returning id;`;
  const mirrors = await Promise.all([concurrent(mirror("A")), concurrent(mirror("B"))]);
  assert.equal(mirrors.filter(Boolean).length, 1); checks++;
  mutate("delete", randomUUID()); checks++;
  sql(`delete from public.canvas_designs where id='${design}';`);
  assert.equal(sql("select count(*) from public.canvas_pages;"), "0"); checks++;
  console.log(`PASS ${checks} isolated PostgreSQL checks including concurrent delete/save, rollback, ownership, permissions and cascade.`);
} finally {
  if (created) docker(["rm", "-f", name]);
}
