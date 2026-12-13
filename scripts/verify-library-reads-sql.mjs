// Read-only library regression checks in a disposable database, never app data.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const name = "kavero-library-proof-" + randomUUID().slice(0, 8);
const owner = randomUUID(), other = randomUUID();
let created = false, checks = 0;
function docker(args, input) {
  const result = spawnSync("docker", args, { input, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Docker command failed.");
  return result.stdout.trim();
}
const sql = (input) => docker(["exec", "-i", name, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], input);
const literal = (value) => value == null ? "null" : "'" + String(value).replaceAll("'", "''") + "'";
const check = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
try {
  docker(["run", "--rm", "--network", "none", "-d", "--name", name, "-e", "POSTGRES_PASSWORD=" + randomUUID(), "postgres:17-alpine"]);
  created = true;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (spawnSync("docker", ["exec", name, "pg_isready", "-U", "postgres"], { windowsHide: true, stdio: "ignore" }).status === 0) { ready = true; break; }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error("Test database did not become ready.");
  sql(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.canvas_designs(id uuid default gen_random_uuid(),user_id uuid,updated_at timestamptz default now());
    create table public.canvas_pages(id uuid default gen_random_uuid(),user_id uuid);
    create table public.canvas_assets(id uuid default gen_random_uuid(),user_id uuid,created_at timestamptz default now(),size_bytes bigint);
    create table public.prompt_templates(id uuid primary key,user_id uuid,name text,prompt text,thumbnail_icon jsonb,sort_order integer,created_at timestamptz,updated_at timestamptz,reference_images jsonb);
    alter table public.prompt_templates enable row level security;
    create policy own_prompts on public.prompt_templates for select to authenticated using(user_id=auth.uid());
    grant select on public.prompt_templates to authenticated;
    insert into public.canvas_designs(user_id) select '${owner}' from generate_series(1,3);
    insert into public.canvas_pages(user_id) select '${owner}' from generate_series(1,6);
    insert into public.canvas_assets(user_id,size_bytes) select '${owner}',n*100 from generate_series(1,30) n;
    insert into public.canvas_assets(user_id,size_bytes) values('${other}',99999);
    insert into public.prompt_templates
      select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${owner}',
        'Search '||n,case when n=35 then 'literal '' %_ ,(x)' else 'Body' end,null,
        case when n<=20 then 0 else 1 end,'2026-12-12T00:00:00.123456Z','2026-12-12T00:00:00Z',
        jsonb_build_array(jsonb_build_object('dataUrl',repeat('x',100000)))
      from generate_series(1,40) n;
    insert into public.prompt_templates values(gen_random_uuid(),'${other}','Search secret','Body',null,0,now(),now(),'[]');
  `);
  const migration = readFileSync("supabase/migrations/202612120003_library_reads.sql", "utf8");
  sql(migration); sql(migration); checks++;
  const usage = JSON.parse(sql(`set role service_role; select public.canvas_library_usage('${owner}');`));
  check(usage, { designs: 3, pages: 6, assets: 30, assetBytes: 46500 });
  assert.throws(() => sql(`set role authenticated; select public.canvas_library_usage('${owner}');`), /permission denied/); checks++;
  const search = (query, cursor, actor = owner, requestedOwner = owner) => JSON.parse(sql(`
    set role authenticated; set request.jwt.claim.sub='${actor}';
    select coalesce(jsonb_agg(to_jsonb(t)),'[]') from public.search_prompt_summaries(
      '${requestedOwner}',${literal(query)},4,${literal(cursor?.sort_order)},${literal(cursor?.created_at)},${literal(cursor?.id)}) t;`));
  const seen = [];
  let cursor;
  while (true) {
    const rows = search("SEARCH", cursor);
    check(rows.some((row) => "reference_images" in row), false);
    const items = rows.slice(0,3);
    seen.push(...items.map((row) => row.id));
    if (rows.length <= 3) break;
    cursor = items.at(-1);
  }
  check(seen.length, 40);
  check(new Set(seen).size, 40);
  const expected = Array.from({ length: 40 }, (_, index) => index+1)
    .sort((a,b) => (a<=20 ? 0 : 1)-(b<=20 ? 0 : 1) || b-a)
    .map((n) => "00000000-0000-4000-8000-" + String(n).padStart(12,"0"));
  check(seen, expected);
  check(search("%_ ,(x)").map((row) => row.name), ["Search 35"]);
  check(search("'").map((row) => row.name), ["Search 35"]);
  check(search("Search", undefined, other, owner), []);
  check(search("Search", undefined, other, other).map((row) => row.name), ["Search secret"]);
  check(Number(sql(`select count(*) from public.prompt_templates where reference_images->0->>'dataUrl' is not null;`)), 40);
  console.log(`PASS ${checks} isolated library SQL checks including totals, literal search, RLS and tied-page ordering.`);
} finally {
  if (created) docker(["rm", "-f", name]);
}
