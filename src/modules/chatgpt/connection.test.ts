// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { generateKeyPair, SignJWT } from "jose";
import { beforeAll, beforeEach, afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/chatgpt/[action]/route";
import { POST as refine } from "@/app/api/prompt-refiner/route";
import { account, digest, update } from "./store";
import { begin, current, disconnect, finish } from "./connection";
import { localOrigin, planStatus } from "./local";
import { readPlanStream } from "./refine";

const user = vi.hoisted(() => ({ id: "user-A" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user } }) },
}) }));
vi.mock("@/lib/provider-keys", () => ({ getUserProviderApiKey: vi.fn(), getUserProviderCredentials: vi.fn() }));
vi.mock("jose", async (importOriginal) => ({
  ...await importOriginal<typeof import("jose")>(),
  createRemoteJWKSet: () => async () => pair.publicKey,
}));

let pair: Awaited<ReturnType<typeof generateKeyPair>>;
let root: string;
const origin = "http://localhost:3030";
const fetcher = vi.fn<typeof fetch>();
const route = (action: string) => ({ params: Promise.resolve({ action }) });
function req(url: string, method = "GET", headers: Record<string, string> = {}) {
  return new NextRequest(url, { method, headers: { host: new URL(url).host, origin, ...headers } });
}
beforeAll(async () => { pair = await generateKeyPair("RS256"); });
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "studio-plan-"));
  vi.stubEnv("KAVERO_CHATGPT_DIR", root);
  vi.stubEnv("KAVERO_DEPLOYMENT_PROFILE", "local-first");
  vi.stubGlobal("fetch", fetcher.mockReset());
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(root, { force: true, recursive: true });
});

const tokenSet = (nonce: string) => new SignJWT({ nonce, email: "demo@example.org" })
  .setProtectedHeader({ alg: "RS256" }).setSubject("subject").setIssuer("https://auth.openai.com")
  .setAudience("oaiapp_demo").setIssuedAt().setExpirationTime("5m").sign(pair.privateKey);
function event(type: string, fields = {}) { return "data: " + JSON.stringify({ type, ...fields }) + "\r\n\r\n"; }

it("binds the 127.0.0.1 callback to the original Studio host, account and browser, then refines via Responses", async () => {
  const start = await POST(req(origin + "/api/chatgpt/start", "POST"), route("start"));
  const url = new URL(start.headers.get("location")!);
  expect(url.origin).toBe("https://auth.openai.com");
  expect(url.searchParams.get("client_id")).toBe("dynamic_agent_client");
  const callback = url.searchParams.get("redirect_uri");
  expect(callback).toBe("http://127.0.0.1:3030/api/chatgpt/callback");
  const forwarded = await GET(req(callback + "?client_id=oaiapp_demo&code=sample&state=" + url.searchParams.get("state")), route("callback"));
  const ticket = forwarded.headers.get("location")!;
  expect(ticket).toMatch(/^http:\/\/localhost:3030\/api\/chatgpt\/finish/);
  expect(ticket).not.toContain("sample");
  const cookie = start.headers.get("set-cookie")!.split(";")[0];
  const complete = () => GET(req(ticket, "GET", { cookie }), route("finish"));
  expect((await GET(req(ticket), route("finish"))).headers.get("location")).toContain("failed");
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(Response.json({
    access_token: "test-access", refresh_token: "test-refresh", id_token: await tokenSet(url.searchParams.get("nonce")!),
    scope: "openid chatgpt.tokens.use.direct offline_access resource.invoke", expires_in: 3600,
  })).mockResolvedValueOnce(Response.json({ models: [
    { slug: "visible", visibility: "list", display_name: "Example" },
    { slug: "hidden", visibility: "hide" },
  ] }));
  expect((await complete()).headers.get("location")).toContain("chatgpt=connected");
  expect((await complete()).headers.get("location")).toContain("chatgpt=failed");
  expect(fetcher).toHaveBeenCalledTimes(2);
  const form = fetcher.mock.calls[0][1]?.body as URLSearchParams;
  expect(digest(form.get("code_verifier")!)).toBe(url.searchParams.get("code_challenge"));
  const status = await planStatus(req(origin), user.id);
  expect(status).toMatchObject({ email: "demo@example.org", models: [{ slug: "visible", name: "Example" }] });
  expect(JSON.stringify(status)).not.toContain("test-access");
  expect(await readFile(join(root, digest(user.id)), "utf8")).not.toContain("test-refresh");
  expect((await account("user-B")).session).toBeUndefined();
  const content = JSON.stringify({ status: "refined", intentSummary: "Example", refinedPrompt: "Blue ocean", question: null, refinementNote: null });
  fetcher.mockResolvedValueOnce(new Response(event("response.output_text.delta", { delta: content }) +
    event("response.completed", { response: { status: "completed" } })));
  const call = (model: string) => refine(new Request(origin + "/api/prompt-refiner", {
    method: "POST", headers: { host: "localhost:3030", origin, "x-kavero-chatgpt": status?.id + "/" + model },
    body: JSON.stringify({ prompt: "Ocean" }),
  })).then(response => response!);
  expect(await (await call("visible")).json()).toMatchObject({ refinedPrompt: "Blue ocean" });
  expect(fetcher.mock.calls[2][0]).toBe("https://api.openai.com/v1/responses");
  expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toMatchObject({ model: "visible", stream: true, store: false });
  expect((await call("hidden")).ok).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(3);
  fetcher.mockResolvedValueOnce(new Response(""));
  expect(await disconnect(user.id, status!.id!)).toBe(true);
  expect((await call("visible")).ok).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(4);
  const again = await begin(user.id, origin, "new");
  expect(again.searchParams.get("client_id")).toBe("oaiapp_demo");
  expect(again.searchParams.get("ext_agent_host_id")).toBe(url.searchParams.get("ext_agent_host_id"));
});

it("rejects non-local hosts, a foreign origin and hosted profiles", () => {
  expect(localOrigin(req("https://studio.example.org"))).toBeNull();
  expect(localOrigin(req(origin, "POST", { origin: "https://example.org" }))).toBeNull();
  vi.stubEnv("KAVERO_DEPLOYMENT_PROFILE", "cloud");
  expect(localOrigin(req(origin))).toBeNull();
});

it("rejects swapped attempts, denial, wrong nonce and incomplete grants", async () => {
  const start = await begin(user.id, origin, "one");
  const reply = { state: start.searchParams.get("state")!, origin, client: "oaiapp_demo", code: "example", expires: Date.now() + 5000 };
  await expect(finish(user.id, reply, "two")).rejects.toThrow();
  await expect(finish("user-B", reply, "one")).rejects.toThrow();
  expect(await finish(user.id, { ...reply, code: "" }, "one")).toBe("cancelled");
  expect(fetcher).not.toHaveBeenCalled();
  for (const scope of ["openid", "openid chatgpt.tokens.use.direct"]) {
    reply.state = (await begin(user.id, origin, "one")).searchParams.get("state")!;
    fetcher.mockResolvedValueOnce(Response.json({ access_token: "example", expires_in: 3600, refresh_token: "test", id_token: await tokenSet("wrong"), scope }));
    expect(await finish(user.id, reply, "one")).toBe("failed");
    expect((await account(user.id)).session).toBeUndefined();
  }
});

it("serializes concurrent refresh and retains the rotated grant", async () => {
  await update(user.id, async record => {
    record.registration = { client: "example", subject: "subject" };
    record.session = { id: "id", access: "old", refresh: "old", email: "", idToken: "", expires: 0, models: [] };
  });
  fetcher.mockResolvedValueOnce(Response.json({ access_token: "new", expires_in: 3600, refresh_token: "replacement" }));
  const sessions = await Promise.all([current(user.id, "id"), current(user.id, "id")]);
  expect(sessions.every(session => session.refresh === "replacement")).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each(["", event("response.failed"), event("response.incomplete"), event("error")])("discards a partial stream %s", async end => {
  const body = new Response(event("response.output_text.delta", { delta: "partial" }) + end).body!;
  await expect(readPlanStream(body)).rejects.toThrow();
});
