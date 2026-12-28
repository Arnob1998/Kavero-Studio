// Local-only recovery drill. Use a new Compose project, account, storage root and gateway per run.
import { tsImport } from "tsx/esm/api";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createDockerSecrets } from "./setup/jwt.mjs";
import { pngFixture } from "./local-generation/png-fixture.mjs";

const mode = process.argv[2];
assert(["sync", "queue", "storage", "download"].includes(mode), "Usage: node scripts/verify-generation-retry.mjs sync|queue|storage|download");
const storage = mode === "storage";
assert(!storage || process.argv.length === 3, "Storage verification has no save attempt");
assert(process.argv.length === 3 || (process.argv.length === 4 && process.argv[3] === "--false-success"), "Unknown option");
const queued = mode === "queue";
const falseSuccess = process.argv[3] === "--false-success";
const host = "127.0.0.1";
const project = "retry-" + randomUUID().slice(0, 12);
const next = resolve("node_modules/next/dist/bin/next");
const pw = resolve("node_modules/@playwright/test/cli.js");
assert(existsSync(next) && existsSync(pw), "Install project dependencies first");
const endpoint = process.env.DOCKER_HOST || execFileSync("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], { encoding: "utf8" }).trim();
assert(/^(unix:|npipe:)/.test(endpoint), "Use a local Docker engine");
mkdirSync("tmp", { recursive: true });
const work = mkdtempSync(resolve("tmp", project + "-"));
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(KAVERO_|NEXT_|PLAYWRIGHT_|SUPABASE_|POSTGRES_|COMPOSE_|LITELLM_|GEMINI_|OPENAI_|GOOGLE_|POSTHOG_)/i.test(key)) delete env[key];
}
const compose = ["compose", "-p", project, "--env-file", join(work, "empty.env"),
  "-f", resolve("compose.yml"), "-f", join(work, "isolation.yml")];
function docker(args, input) {
  return execFileSync("docker", [...compose, ...args], {
    input, env, encoding: "utf8", windowsHide: true, stdio: ["pipe", "pipe", "inherit"],
  }).trim();
}
const sql = input => docker(["exec", "-T", "supabase-db", "psql", "-U", "postgres", "-XqAt", "-v", "ON_ERROR_STOP=1"], input);
async function listen(server) {
  server.listen(0, host);
  await once(server, "listening");
  return server.address().port;
}
const image = pngFixture().toString("base64");
const probeImage = pngFixture({width:1024, height:1024, filter:1}).toString("base64");
let probing = false, probeCalls = 0;
let calls = 0;
const gateway = createServer((req, res) => {
  if (req.method === "POST") { if (probing) probeCalls++; else calls++; }
  if (req.method !== "POST" || req.url !== "/v1/chat/completions") return res.writeHead(404).end();
  req.resume();
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ choices: [{ message: { content: "", images: [
    { image_url: { url: "data:image/png;base64," + (probing ? probeImage : image) } },
  ] } }] }));
});
let app;
let started = false;
try {
  const reservation = createServer();
  const appPort = await listen(reservation);
  reservation.unref();
  const origin = "http://" + host + ":" + appPort;
  const fake = "http://" + host + ":" + await listen(gateway);
  const dbSocket = createServer();
  const dbPort = await listen(dbSocket);
  dbSocket.close();
  const supabase = "http://" + host + ":" + dbPort;
  Object.assign(env, createDockerSecrets(), {
    SUPABASE_KONG_PORT: String(dbPort), NEXT_PUBLIC_SUPABASE_URL: supabase, SUPABASE_INTERNAL_URL: supabase,
    NEXT_PUBLIC_SITE_URL: origin, KAVERO_API_ORIGIN: origin, NEXT_TELEMETRY_DISABLED: "1",
    KAVERO_DEPLOYMENT_PROFILE: "local-first", KAVERO_AUTH_MODE: "password",
    KAVERO_STORAGE_PROVIDER: "kavero-managed", KAVERO_MANAGED_STORAGE_BACKEND: "local-filesystem",
    KAVERO_LOCAL_STORAGE_ROOT: join(work, "storage"), KAVERO_MODEL_GATEWAY: "litellm",
    KAVERO_LITELLM_BASE_URL: fake, KAVERO_GATEWAY_GEMINI_CONFIGURED: "1",
    KAVERO_GENERATION_QUEUE: queued ? "worker" : "off",
  });
  if (storage) Object.assign(env, { GOOGLE_DRIVE_CLIENT_ID: "local-fixture", GOOGLE_DRIVE_CLIENT_SECRET: "local-fixture" });
  if (!storage) {
    const alias = "kavero-image-generation-default";
    env.KAVERO_MODEL_DEPLOYMENTS = JSON.stringify({[alias]:{revision:"fixture", deployment:project}});
    for (const key of Object.keys(process.env)) if (key.startsWith("KAVERO_")) delete process.env[key];
    Object.assign(process.env, env);
    const {probeManaged} = await tsImport("../src/modules/generation/services/managed-probe.ts", import.meta.url);
    const {standardRender} = await tsImport("../src/modules/model-providers/server/operation-evidence.ts", import.meta.url);
    probing = true;
    const receipt = await probeManaged({alias, operation:"text-to-image", settings:standardRender}, 0.01,
      async scope => scope.gateway === fake && new URL(fake).hostname === "127.0.0.1");
    probing = false;
    assert.equal(probeCalls, 1);
    env.KAVERO_MODEL_EVIDENCE = JSON.stringify([receipt]);
  }
  mkdirSync(env.KAVERO_LOCAL_STORAGE_ROOT);
  writeFileSync(join(work, "empty.env"), "");
  writeFileSync(join(work, "isolation.yml"), `services:
  supabase-kong:
    ports: !override ["127.0.0.1:${dbPort}:8000"]
`);
  started = true;
  docker(["up", "-d", "--build", "supabase-bootstrap"]);
  docker(["wait", "supabase-bootstrap"]);
  sql(`CREATE SEQUENCE retry_attempt;
    CREATE FUNCTION interrupt_save() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF nextval('retry_attempt') = 1 THEN RAISE EXCEPTION 'fixture interrupted save'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fail_first BEFORE INSERT ON public.generated_images
      FOR EACH ROW EXECUTE FUNCTION interrupt_save();`);
  const email = project + "@example.com";
  const password = randomUUID();
  const signup = await fetch(supabase + "/auth/v1/signup", {
    method: "POST", headers: { "Content-Type": "application/json", apikey: env.SUPABASE_ANON_KEY },
    body: JSON.stringify({ email, password }),
  });
  assert(signup.ok, "Disposable signup failed: " + signup.status);
  for (const file of ["src", "public", "config", "scripts", "next.config.ts", "package.json", "postcss.config.mjs", "tsconfig.json"]) {
    if (existsSync(file)) cpSync(file, join(work, file), { recursive: true });
  }

  reservation.close();
  app = spawn(process.execPath, [next, "dev", "--hostname", host, "--port", String(appPort)],
    { cwd: work, env, stdio: "inherit", windowsHide: true });
  const deadline = Date.now() + 90_000;
  while (true) {
    assert(Date.now() < deadline, "Local app failed to start");
    assert.equal(app.exitCode, null, "Local app stopped");
    const page = await fetch(origin + "/auth/login", { signal: AbortSignal.timeout(90000) }).catch(() => null);
    if (page?.ok) break;
    if (page) throw Error("Local login returned " + page.status);
    await delay(1000);
  }
  const report = join(work, "browser-report.json");
  const suite = queued ? "generation-queue" : "generate-canvas";
  const grep = storage ? "reconnects storage in another tab" : "after reload and retries only the save|failed synchronous save";
  const child = spawn(process.execPath, [pw, "test", suite + ".spec.ts", "--grep", grep,
    "--workers=1", "--forbid-only", "--retries=0", "--reporter=line,json", "--output", join(work, "results")], {
    env: { ...env, PLAYWRIGHT_BASE_URL: origin, KAVERO_E2E_FIXTURE: "1", KAVERO_E2E_QUEUE: queued ? "1" : "0",
      KAVERO_E2E_STORAGE: storage ? "1" : "0", KAVERO_E2E_FAIL_SAVE: storage ? "0" : "1",
      KAVERO_E2E_MISSING_RECEIPT: mode === "download" ? "1" : "0",
      KAVERO_E2E_FALSE_SUCCESS: falseSuccess ? "1" : "0",
      PLAYWRIGHT_JSON_OUTPUT_FILE: report, KAVERO_E2E_EMAIL: email, KAVERO_E2E_PASSWORD: password },
    stdio: "inherit", windowsHide: true,
  });
  assert.equal((await once(child, "exit"))[0], 0, "Browser verification failed");
  assert(!falseSuccess, "The fresh read accepted a false save confirmation");
  const { stats } = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(stats.expected, 1, "Expected one completed browser drill");
  assert.equal(stats.skipped, 0, "A skipped browser drill cannot verify recovery");
  if (storage) {
    assert.equal(calls, 0, "Connecting storage must not invoke the provider");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "0");
    console.log("PASS storage", "draft preserved, zero provider calls, zero saved images");
  } else {
    assert.equal(calls, 1, "Expected exactly one request at the fixture provider");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "1");
    assert.equal(sql("SELECT last_value FROM retry_attempt;"), "2");
    console.log("PASS", mode, "one provider call, two insert attempts, one saved image");
  }
} finally {
  gateway.close();
  if (app && app.exitCode === null) {
    app.kill();
    await Promise.race([once(app, "exit"), delay(5000)]);
  }
  try {
    if (started) docker(["down", "--volumes", "--rmi", "local"]);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}
