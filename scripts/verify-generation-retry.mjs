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
assert(["sync", "queue", "cancel", "sequence", "storage", "assets", "accounts", "deployment", "ui", "download"].includes(mode), "Usage: node scripts/verify-generation-retry.mjs sync|queue|cancel|sequence|storage|assets|accounts|deployment|ui|download");
const sequence = mode === "sequence";
const deployment = mode === "deployment";
const probePlanner = sequence || deployment;
const ui = mode === "ui";
const storage = mode === "storage" || ui;
const assets = mode === "assets";
const accounts = mode === "accounts";
const peerImage = pngFixture({ color: 42 }).toString("base64");
assert(process.argv.length === 3 || (process.argv.length === 4 && process.argv[3] === "--false-success"), "Unknown option");
const cancel = mode === "cancel";
const queued = mode === "queue" || cancel;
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
const plan = {
  title: "Arrival", sequenceType: "carousel", countRationale: "Two beats",
  sharedRules: { style: "Editorial", subject: null, character: null, product: null, palette: null, typography: null, composition: null },
  frames: [
    { id: "frame-1", purpose: "Approach", prompt: "Boat approaching the dock", referenceIds: [], dependencies: [] },
    { id: "frame-2", purpose: "Arrival", prompt: "Boat at the dock", referenceIds: [], dependencies: ["frame-1"] },
  ],
  warnings: [], assumptions: [],
};
let sequenceInput;
let deploymentRequest;
let refreshRenderer;
let planning = false;
let probing = false, probeCalls = 0;
let calls = 0;
// Hold the first job until Playwright has cancelled the waiting job.
const release = Promise.withResolvers();
const gateway = createServer(async (req, res) => {
  if (cancel && req.method === "GET" && req.url === "/release") {
    release.resolve();
    return res.writeHead(204).end();
  }
  if (req.method === "POST") { if (probing) probeCalls++; else calls++; }
  if (req.method !== "POST" || req.url !== "/v1/chat/completions") return res.writeHead(404).end();
  req.resume();
  if (cancel && !probing) await release.promise;
  res.setHeader("Content-Type", "application/json");
  if (planning) return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }));
  res.end(JSON.stringify({ choices: [{ message: { content: "", images: [
    { image_url: { url: "data:image/png;base64," + (probing ? probeImage : accounts && calls === 2 ? peerImage : image) } },
  ] } }] }));
});
let app;
async function stopApp() {
  if (app && app.exitCode === null) {
    app.kill();
    await Promise.race([once(app, "exit"), delay(5000)]);
  }
}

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
  if (!storage && !assets) {
    const alias = "kavero-image-generation-default";
    const planner = "kavero-chat-orchestration-default";
    const pin = { revision: "fixture", deployment: project };
    env.KAVERO_MODEL_DEPLOYMENTS = JSON.stringify(probePlanner ? { [alias]: pin, [planner]: pin } : { [alias]: pin });
    for (const key of Object.keys(process.env)) if (key.startsWith("KAVERO_")) delete process.env[key];
    Object.assign(process.env, env);
    const {probeManaged} = await tsImport("../src/modules/generation/services/managed-probe.ts", import.meta.url);
    const {standardRender, requireEvidence} = await tsImport("../src/modules/model-providers/server/operation-evidence.ts", import.meta.url);
    probing = true;
    const confirmLocal = async scope => scope.gateway === fake && new URL(fake).hostname === "127.0.0.1";
    const renderer = { alias, operation: "text-to-image", settings: standardRender };
    const planTarget = { alias: planner, operation: "plan", references: 0, types: [] };
    const receipts = [await probeManaged(renderer, 0.01, confirmLocal)];
    if (probePlanner) {
      planning = true;
      receipts.push(await probeManaged(planTarget, 0.01, confirmLocal));
      planning = false;
    }
    if (sequence) {
      sequenceInput = {
        approval: { goal: "Boat arrives", plan, revision: 1, plannerCallsUsed: 1, references: [],
          plannerModelAlias: planner, imageModelAlias: alias },
        render: { ...standardRender, referenceImages: [] },
      };
    }
    probing = false;
    assert.equal(probeCalls, probePlanner ? 2 : 1);
    env.KAVERO_MODEL_EVIDENCE = JSON.stringify(receipts);
    if (deployment) {
      deploymentRequest = { ...standardRender, modelAlias: alias, referenceImages: [],
        prompt: "Fixture deployment change", clientRunId: randomUUID() };
      process.env.KAVERO_MODEL_EVIDENCE = env.KAVERO_MODEL_EVIDENCE;
      assert.equal(requireEvidence(renderer), null, "Original renderer receipt must be valid");
      assert.equal(requireEvidence(planTarget), null, "Original planner receipt must be valid");
      const changed = { ...pin, deployment: project + "-new" };
      process.env.KAVERO_MODEL_DEPLOYMENTS = JSON.stringify({ [alias]: changed, [planner]: pin });
      // Simulate an operator forgetting to update the app pin, only in the fault run.
      if (!falseSuccess) env.KAVERO_MODEL_DEPLOYMENTS = process.env.KAVERO_MODEL_DEPLOYMENTS;
      assert.equal(requireEvidence(planTarget), null, "Unchanged planner must retain its evidence");
      refreshRenderer = async () => {
        probing = true;
        receipts.push(await probeManaged(renderer, 0.01, confirmLocal));
        probing = false;
        assert.equal(probeCalls, 3);
        env.KAVERO_MODEL_EVIDENCE = JSON.stringify(receipts);
        process.env.KAVERO_MODEL_EVIDENCE = env.KAVERO_MODEL_EVIDENCE;
        assert.equal(requireEvidence(planTarget), null, "Renderer refresh must preserve planner evidence");
      };
    }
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
  if (!cancel && !sequence && !storage && !assets && !deployment) sql(`CREATE SEQUENCE retry_attempt;
    CREATE FUNCTION interrupt_save() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF nextval('retry_attempt') <= ${accounts ? 2 : 1} THEN RAISE EXCEPTION 'fixture interrupted save'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fail_first BEFORE INSERT ON public.generated_images
      FOR EACH ROW EXECUTE FUNCTION interrupt_save();`);
  // In this disposable database only, acknowledge resume while losing its output link.
  if (sequence && falseSuccess) sql(`CREATE FUNCTION lose_frame() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.record #>> '{execution,status}' = 'cancelled' AND NEW.record #>> '{execution,status}' = 'running' THEN
        NEW.record = jsonb_set(NEW.record, '{outputs}', '[]'::jsonb);
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER lose_frame BEFORE UPDATE ON public.sequence_runs
      FOR EACH ROW EXECUTE FUNCTION lose_frame();`);
  if (assets && falseSuccess) sql(`CREATE FUNCTION retain_asset() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RETURN NULL; END $$;
    CREATE TRIGGER retain_asset BEFORE DELETE ON public.canvas_assets
      FOR EACH ROW EXECUTE FUNCTION retain_asset();`);
  const email = project + "@example.com";
  const otherEmail = project + "-other@example.com";
  const password = randomUUID();
  async function register(email) {
    const response = await fetch(supabase + "/auth/v1/signup", {
      method: "POST", headers: { "Content-Type": "application/json", apikey: env.SUPABASE_ANON_KEY },
      body: JSON.stringify({ email, password }),
    });
    assert(response.ok, "Disposable signup failed: " + response.status);
    return response;
  }
  const signup = await register(email);
  if (assets || accounts) await register(otherEmail);
  if (sequence) {
    const account = await signup.json();
    sequenceInput.owner = account.id ?? account.user?.id;
    assert(sequenceInput.owner, "Expected disposable owner");
  }
  for (const file of ["src", "public", "config", "scripts", "next.config.ts", "package.json", "postcss.config.mjs", "tsconfig.json"]) {
    if (existsSync(file)) cpSync(file, join(work, file), { recursive: true });
  }

  if (mode === "storage" && falseSuccess) {
    // Inject a lost draft only into the disposable app copy.
    const file = join(work, "src/modules/generation/components/generate-page.tsx");
    const source = readFileSync(file, "utf8");
    const handler = "onCancel={() => resolveGateDialog(false)}";
    assert.equal(source.split(handler).length, 2, "Expected one storage dialog dismissal");
    writeFileSync(file, source.replace(handler, 'onCancel={() => { setPromptText(""); resolveGateDialog(false); }}'));
  }
  if (accounts && falseSuccess) {
    // Only the disposable app loses retained results on sign-out.
    const file = join(work, "src/components/site-nav-client.tsx");
    const source = readFileSync(file, "utf8");
    const handler = "await supabase.auth.signOut();";
    assert.equal(source.split(handler).length, 2, "Expected one account sign-out handler");
    writeFileSync(file, source.replace(handler, `await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("kavero-generated-save-recovery");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    ${handler}`));
  }
  reservation.close();
  async function runBrowser(stage) {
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
    const report = join(work, stage + "-report.json");
    const [suite, grep] = {
      deployment: ["model-deployment", "requires new renderer evidence"],
      accounts: ["account-switch", "recovers only the returning account"],
      assets: ["canvas-assets", "keeps same-name Canvas assets"],
      sequence: ["sequence-recovery", "recovers a cancelled frame"],
      cancel: ["generation-queue", "cancels a waiting job"],
      queue: ["generation-queue", "after reload and retries only the save"],
      ui: ["keyboard-access", "keyboard access"],
      storage: ["generate-canvas", "reconnects storage in another tab"],
      sync: ["generate-canvas", "failed synchronous save"],
      download: ["generate-canvas", "failed synchronous save"],
    }[mode];
    const child = spawn(process.execPath, [pw, "test", suite + ".spec.ts", "--grep", grep,
      "--workers=1", "--forbid-only", "--retries=0", "--reporter=line,json", "--output", join(work, "results")], {
      env: { ...env, PLAYWRIGHT_BASE_URL: origin, KAVERO_E2E_FIXTURE: "1", KAVERO_E2E_QUEUE: queued ? "1" : "0",
        KAVERO_E2E_DEPLOYMENT: deployment ? JSON.stringify({ stage, request: deploymentRequest }) : "",
        KAVERO_E2E_ACCOUNTS: accounts ? otherEmail : "",
        KAVERO_E2E_SEQUENCE: sequence ? JSON.stringify(sequenceInput) : "",
        KAVERO_E2E_RELEASE: cancel ? fake + "/release" : "",
        KAVERO_E2E_UI: ui ? "1" : "0",
        KAVERO_E2E_STORAGE: storage ? "1" : "0", KAVERO_E2E_OTHER: assets ? otherEmail : "",
        KAVERO_E2E_PNG: assets ? image : "", KAVERO_E2E_OTHER_PNG: assets ? peerImage : "",
        KAVERO_E2E_FAIL_SAVE: deployment || storage || assets || cancel || sequence ? "0" : "1",
        KAVERO_E2E_MISSING_RECEIPT: mode === "download" ? "1" : "0",
        KAVERO_E2E_FALSE_SUCCESS: falseSuccess && !accounts ? "1" : "0",
        PLAYWRIGHT_JSON_OUTPUT_FILE: report, KAVERO_E2E_EMAIL: email, KAVERO_E2E_PASSWORD: password },
      stdio: "inherit", windowsHide: true,
    });
    const [exitCode] = await once(child, "exit");
    if (cancel && exitCode !== 0) {
      console.error("Queue diagnostic", calls, sql("SELECT state, http_status FROM public.generation_jobs ORDER BY created_at;"));
    }
    assert.equal(exitCode, 0, "Browser verification failed");
    assert(!falseSuccess, "The fresh read accepted a false confirmation");
    const { stats } = JSON.parse(readFileSync(report, "utf8"));
    assert.equal(stats.expected, ui ? 2 : 1, "Expected all browser drills to complete");
    assert.equal(stats.skipped, 0, "A skipped browser drill cannot verify recovery");
  }
  if (deployment) {
    await runBrowser("stale");
    assert.equal(calls, 0, "Stale evidence must block before generation");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "0");
    await stopApp();
    assert(app.exitCode !== null || app.signalCode !== null, "Stale app must stop before restart");
    await refreshRenderer();
    await runBrowser("fresh");
    assert.equal(calls, 1, "Only the freshly verified profile may generate");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "1");
    console.log("PASS deployment stale blocked, planner retained, three probes, one generation, one saved image");
  } else {
    await runBrowser(mode);
  }
  if (sequence) {
    assert.equal(calls, 1, "Sequence recovery must not regenerate the first frame");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "1");
    assert.equal(sql("SELECT count(*) FROM public.sequence_runs;"), "1");
    console.log("PASS sequence one provider call, one saved image, resumed at frame 2");
  } else if (cancel) {
    assert.equal(calls, 1, "Duplicate and cancelled jobs must not generate");
    assert.equal(sql("SELECT string_agg(state, ',' ORDER BY state) FROM public.generation_jobs;"), "cancelled,completed");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "1");
    console.log("PASS cancel one provider call, one completed job, one cancelled job, one saved image");
  } else if (accounts) {
    assert.equal(calls, 2, "Returning to the first account must not regenerate");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "1");
    assert.equal(sql("SELECT last_value FROM retry_attempt;"), "3");
    console.log("PASS accounts two owners, two generations, three insert attempts, one recovered image");
  } else if (assets) {
    assert.equal(calls, 0, "Canvas file operations must not invoke the provider");
    assert.equal(sql("SELECT count(*) FROM public.canvas_assets;"), "1");
    console.log("PASS assets two owners, two uploads, one deletion, surviving bytes intact, zero provider calls");
  } else if (storage) {
    assert.equal(calls, 0, "Connecting storage must not invoke the provider");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "0");
    console.log(ui ? "PASS ui keyboard sign-in, account menu and storage dialogs at two widths" : "PASS storage", "draft preserved, zero provider calls, zero saved images");
  } else if (!deployment) {
    assert.equal(calls, 1, "Expected exactly one request at the fixture provider");
    assert.equal(sql("SELECT count(*) FROM public.generated_images;"), "1");
    assert.equal(sql("SELECT last_value FROM retry_attempt;"), "2");
    console.log("PASS", mode, "one provider call, two insert attempts, one saved image");
  }
} finally {
  release.resolve();
  gateway.close();
  await stopApp();
  try {
    if (started) docker(["down", "--volumes", "--rmi", "local"]);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}
