// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import sharp from "sharp";
import { personalProbe } from "./personal-probe";
import { requireEvidence, standardRender } from "@/modules/model-providers/server/operation-evidence";

const { table, key } = vi.hoisted(() => ({ table: vi.fn(), key: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: table }) }));
vi.mock("@/lib/provider-keys", () => ({ getUserProviderApiKey: key, getUserProviderCredentials: key }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function setup() {
  const alias = "kavero-image-generation-default";
  const input = { alias, operation: "text-to-image" };
  const target = { alias, operation: "text-to-image" as const, settings: standardRender };
  vi.stubEnv("KAVERO_MODEL_GATEWAY", "");
  vi.stubEnv(
    "KAVERO_MODEL_DEPLOYMENTS",
    JSON.stringify({ [alias]: { revision: "v1", deployment: "direct", estimateUSD: 0.03 } }),
  );
  key.mockResolvedValue("fixture");
  const rows = new Map<string, Record<string, unknown>>();
  table.mockImplementation(() => {
    let patch = {};
    const conditions: ((row: Record<string, unknown>) => boolean)[] = [];
    const field = (row: Record<string, unknown>, name: string) => {
      const [key, child] = name.split("->>");
      return child ? (row[key] as Record<string, unknown> | null)?.[child] : row[key];
    };
    const chain = {
      upsert: async (data: Record<string, unknown>) => {
        const id = JSON.stringify([data.owner_id, data.scope_hash]);
        rows.set(id, { receipt: null, ...rows.get(id), ...data });
        return { error: null };
      },
      update: (data: object) => {
        patch = data;
        return chain;
      },
      eq: (name: string, value: unknown) => {
        conditions.push((row) => field(row, name) === value);
        return chain;
      },
      gt: (name: string, value: string) => {
        conditions.push((row) => String(field(row, name)) > value);
        return chain;
      },
      is: (name: string, value: null) => chain.eq(name, value),
      select: () => chain,
      maybeSingle: async () => {
        const row = [...rows.values()].find((candidate) => conditions.every((match) => match(candidate)));
        if (row) Object.assign(row, patch);
        return { data: row ? structuredClone(row) : null, error: null };
      },
    };
    return chain;
  });
  const png = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "red" } })
    .composite([{ input: Buffer.from('<svg width="64" height="64"><rect width="32" height="32"/></svg>') }])
    .png()
    .toBuffer();
  const send = vi.fn(async () =>
    Response.json({
      candidates: [
        { content: { parts: [{ inlineData: { mimeType: "image/png", data: png.toString("base64") } }] } },
      ],
    }),
  );
  vi.stubGlobal("fetch", send);
  return { png, input, target, send, stored: () => [...rows.values()] };
}

it("does not dispatch a second paid check while the first is in flight", async () => {
  const { input, send } = await setup();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const reply = send.getMockImplementation()!;
  send.mockImplementationOnce(async () => {
    started.resolve();
    await release.promise;
    return reply();
  });
  const quote = await (await personalProbe("owner", input)).json();
  const first = personalProbe("owner", { ...input, confirmation: quote.confirmation });
  await started.promise;
  try {
    expect(send).toHaveBeenCalledTimes(1);
    const second = await personalProbe("owner", input);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: expect.stringMatching(/in progress/i) });
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    release.resolve();
    expect((await first).status).toBe(200);
  }
});

it("binds the price, account, controls and one-use confirmation to checked output", async () => {
  const { png, input, target, send, stored } = await setup();
  try {
    const quote = await (await personalProbe("owner", input)).json();
    expect(quote).toMatchObject({ estimateUSD: 0.03, confirmation: expect.any(String) });
    const approved = { ...input, confirmation: quote.confirmation };
    expect((await personalProbe("other", approved)).status).toBe(409);
    expect((await personalProbe("owner", { ...approved, count: 2 })).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    expect((await personalProbe("owner", approved)).status).toBe(200);
    expect((await personalProbe("owner", approved)).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await requireEvidence(target, "direct-gemini", { userId: "owner", apiKey: "fixture" })).toBeNull();
    expect(
      (await requireEvidence(target, "direct-gemini", { userId: "owner", apiKey: "rotated" }))?.status,
    ).toBe(409);
    expect(JSON.stringify(stored())).not.toContain("fixture");

    vi.stubEnv("KAVERO_MODEL_GATEWAY", "litellm");
    vi.stubEnv("KAVERO_MODEL_GATEWAY_CREDENTIAL_MODE", "user-required");
    vi.stubEnv("KAVERO_LITELLM_BASE_URL", "http://localhost:4000");
    vi.stubEnv("KAVERO_LITELLM_API_KEY", "fixture");
    vi.stubEnv("KAVERO_LITELLM_ROUTING_SECRET", "x".repeat(43));
    const connection = { apiKey: "fixture-personal-012345678901234567890" };
    key.mockResolvedValue(connection);
    const gatewayRequest = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).api_key).toBe(connection.apiKey);
      const url = "data:image/png;base64," + png.toString("base64");
      return Response.json({ choices: [{ message: { content: "", images: [{ image_url: { url } }] } }] });
    });
    vi.stubGlobal("fetch", gatewayRequest);
    const next = await (await personalProbe("owner", input)).json();
    expect(next.confirmation).toBeTruthy();
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect((await personalProbe("owner", { ...input, confirmation: next.confirmation })).status).toBe(200);
    expect(gatewayRequest).toHaveBeenCalledTimes(1);
    expect(await requireEvidence(target, undefined, { userId: "owner" })).toBeNull();
    key.mockResolvedValue({ ...connection, apiKey: "rotated-personal-012345678901234567890" });
    expect((await requireEvidence(target, undefined, { userId: "owner" }))?.status).toBe(409);
    expect(JSON.stringify(stored())).not.toContain(connection.apiKey);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

it("requires fresh consent after an abandoned check and ignores its late success", async () => {
  const { input, target, send } = await setup();
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const quote = await (await personalProbe("owner", input)).json();
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const reply = send.getMockImplementation()!;
  send.mockImplementationOnce(async () => {
    entered.resolve();
    await finish.promise;
    return reply();
  });
  const first = personalProbe("owner", { ...input, confirmation: quote.confirmation });
  await entered.promise;
  try {
    clock.mockReturnValue(now + 300_001);
    const replacement = await (await personalProbe("owner", input)).json();
    expect(replacement.confirmation).toEqual(expect.any(String));
    expect(replacement.confirmation).not.toBe(quote.confirmation);
    expect(send).toHaveBeenCalledTimes(1);
    send.mockImplementationOnce(async () => Response.json({ candidates: [] }));
    const failed = await personalProbe("owner", { ...input, confirmation: replacement.confirmation });
    expect(failed.status).toBe(502);
  } finally {
    finish.resolve();
  }
  expect((await first).ok).toBe(false);
  expect(
    (await requireEvidence(target, "direct-gemini", { userId: "owner", apiKey: "fixture" }))?.status,
  ).toBe(409);
  expect(send).toHaveBeenCalledTimes(2);
});

it("does not send an expired attempt to the provider after a long wait for capacity", async () => {
  const { input, send } = await setup();
  const quote = await (await personalProbe("owner", input)).json();
  const now = Date.now();
  await personalProbe("owner", { ...input, confirmation: quote.confirmation }, async (work) => {
    vi.spyOn(Date, "now").mockReturnValue(now + 301_000);
    return work();
  });
  expect(send).not.toHaveBeenCalled();
});

it("allows a new estimate after an inconclusive check without retrying automatically", async () => {
  const { input, send } = await setup();
  send.mockImplementationOnce(async () => Response.json({ candidates: [] }));
  const quote = await (await personalProbe("owner", input)).json();
  const attempt = await personalProbe("owner", { ...input, confirmation: quote.confirmation });
  expect(attempt.status).toBe(502);
  const next = await (await personalProbe("owner", input)).json();
  expect(next.confirmation).toEqual(expect.any(String));
  expect(next.confirmation).not.toBe(quote.confirmation);
  expect(send).toHaveBeenCalledTimes(1);
});

it("rejects a superseded estimate even when the price stays the same", async () => {
  const { input, send } = await setup();
  const original = await (await personalProbe("owner", input)).json();
  const current = await (await personalProbe("owner", input)).json();
  expect(current.confirmation).toEqual(expect.any(String));
  expect(current.confirmation).not.toBe(original.confirmation);
  expect((await personalProbe("owner", { ...input, confirmation: original.confirmation })).status).toBe(409);
  expect(send).not.toHaveBeenCalled();
  expect((await personalProbe("owner", { ...input, confirmation: current.confirmation })).status).toBe(200);
  expect(send).toHaveBeenCalledTimes(1);
});

it("requires new consent when the operator changes the price", async () => {
  const { input, send } = await setup();
  const original = await (await personalProbe("owner", input)).json();
  expect(original.estimateUSD).toBe(0.03);
  vi.stubEnv(
    "KAVERO_MODEL_DEPLOYMENTS",
    JSON.stringify({ [input.alias]: { revision: "v1", deployment: "direct", estimateUSD: 0.08 } }),
  );
  expect((await personalProbe("owner", { ...input, confirmation: original.confirmation })).status).toBe(409);
  expect(send).not.toHaveBeenCalled();
  expect(await (await personalProbe("owner", input)).json()).toMatchObject({
    estimateUSD: 0.08,
    confirmation: expect.any(String),
  });
});
