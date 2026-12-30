// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.user } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
import { generationSubmissionStatus } from "./submission-status";
function db(overrides: Record<string, unknown> = {}, unavailable = false) {
  const data: Record<string, unknown> = {
    generation_submissions: { id: "submission", owner_id: "owner", created_at: "2026-12-13", runner_token: "SECRET" },
    generation_submission_variants: [{ variant: 1, state: "unknown", dispatch_token: "SECRET" }],
    generation_save_outputs: [{ id: "image", output_id: "output", variant: 1, mime_type: "image/png", state: "saved", object_mapping: "SECRET" }],
    generation_save_batches: { state: "open", run_metadata: { prompt: "Original", model_id: "model", model_label: "Model", settings: { count: 1 } }, destination: "SECRET" }, ...overrides,
  };
  const filters: Array<[string, string, unknown]> = [];
  const from = vi.fn((table: string) => {
    const result = { data: data[table], error: unavailable ? new Error("offline") : null };
    const query = { select: () => query, eq: (key: string, value: unknown) => { filters.push([table, key, value]); return query; }, order: () => query,
      maybeSingle: async () => result, then: (resolve: (r: typeof result) => unknown) => Promise.resolve(result).then(resolve) };
    return query;
  });
  mocks.admin.mockReturnValue({ from }); return { from, filters };
}
const request = (owner = "owner") => new Request("http://localhost/api/generation-submissions?clientRunId=key", { headers: { "x-kavero-generation-owner": owner } });
beforeEach(() => { vi.resetAllMocks(); mocks.user.mockResolvedValue({ data: { user: { id: "owner" } }, error: null }); });
it("authenticates and binds the expected account before accessing receipts", async () => {
  expect((await generationSubmissionStatus(request("wrong"))).status).toBe(409); expect(mocks.admin).not.toHaveBeenCalled();
  mocks.user.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await generationSubmissionStatus(request())).status).toBe(401);
});
it("whitelists status/saved links, scopes every table by owner and never returns tokens/mappings", async () => {
  const database = db(); const response = await generationSubmissionStatus(request());
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = await response.json();
  expect(body.outputs[0].contentUrl).toBe("/api/gallery/images/image/content"); expect(body.variants).toEqual([{ variant: 1, state: "unknown" }]);
  expect(JSON.stringify(body)).not.toContain("SECRET");
  for (const table of database.from.mock.calls.map(([table]) => table)) expect(database.filters).toContainEqual([table, "owner_id", "owner"]);
});
it("keeps missing and unavailable outcomes conservative", async () => {
  db({ generation_submissions: null }); expect((await generationSubmissionStatus(request())).status).toBe(404);
  db({}, true); expect((await generationSubmissionStatus(request())).status).toBe(503);
});
it("never supplies a content link for removed history", async () => {
  db({ generation_save_batches: { state: "deleted", run_metadata: null } });
  const body = await (await generationSubmissionStatus(request())).json();
  expect(body.outputs[0]).toMatchObject({ state: "deleted" }); expect(body.outputs[0].contentUrl).toBeUndefined(); expect(body.run).toBeNull();
});
it("does not need received bytes or saved history to report a dispatched receipt", async () => {
  db({ generation_save_outputs: [], generation_save_batches: null, generation_submission_variants: [{ variant: 1, state: "dispatched" }] });
  const response = await generationSubmissionStatus(request()); expect(response.status).toBe(200);
  expect((await response.json()).outputs).toEqual([]);
});

it("reports expected identities and ignores private metadata and receipt order in the revision", async () => {
  const variants = [{ variant: 1, state: "received", outputs: [{ id: "a", sha256: "SECRET" }, { id: "b" }] }];
  db({ generation_submissions: { id: "submission", variant_count: 2 }, generation_submission_variants: variants });
  const first = await (await generationSubmissionStatus(request())).json();
  expect(first.expectedCount).toBe(2);
  expect(first.variants).toEqual([{ variant: 1, state: "received", outputIds: ["a","b"] }]);
  expect(first.revision).toMatch(/^[a-f0-9]{64}$/);
  variants[0].outputs.reverse();
  expect((await (await generationSubmissionStatus(request())).json()).revision).toBe(first.revision);
});
