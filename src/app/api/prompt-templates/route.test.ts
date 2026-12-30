import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ client: vi.fn(), prepare: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/modules/templates/prompt-reference-files", () => ({
  preparePromptReferences: mocks.prepare,
  promptReferenceFailure: (error: { message: string; preparedReferences?: unknown[] }) => Response.json({
    error: error.message, preparedReferences: error.preparedReferences ?? [],
  }, { status: 502 }),
}));
import { GET as list, POST as create } from "./route";
import { GET as detail, PATCH as update, DELETE as remove } from "./[id]/route";

const image = { name: "legacy.png", mimeType: "image/png", size: 3, dataUrl: "data:image/png;base64,AAAA" };
const base = { id: "saved", user_id: "owner", name: "Prompt", prompt: "Draw.", thumbnail_icon: null, reference_images: [image], sort_order: 0, created_at: "2026-12-12T00:00:00.000Z", updated_at: "2026-12-12T00:00:00.000Z" };
function fixture(owner: string | null = "owner") {
  let columns = "", changes: Record<string, unknown> = {};
  const filters = new Map<string, unknown>();
  const result = () => {
    if ([...filters].some(([key, value]) => base[key as keyof typeof base] !== value)) return { data: null, error: null };
    const row = { ...base, ...changes };
    return { data: Object.fromEntries(columns.split(",").map((column) => column.trim()).map((key) => [key, row[key as keyof typeof row]])), error: null };
  };
  const query: any = {
    select: vi.fn((value: string) => { columns = value; return query; }),
    eq: vi.fn((key: string, value: unknown) => { filters.set(key, value); return query; }),
    order: vi.fn(() => query),
    limit: vi.fn(() => query),
    or: vi.fn(() => query),
    insert: vi.fn((value: object) => { changes = value as Record<string, unknown>; return query; }),
    update: vi.fn((value: object) => { changes = value as Record<string, unknown>; return query; }),
    delete: vi.fn(() => query),
    single: vi.fn(async () => result()),
    maybeSingle: vi.fn(async () => result()),
    then: (resolve: (value: unknown) => void) => {
      const response = result();
      resolve({ ...response, data: response.data ? [response.data] : [] });
    },
  };
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: owner ? { id: owner } : null }, error: null })) },
    from: vi.fn(() => query),
    rpc: vi.fn(async () => ({ data: [{ id: base.id, name: base.name, prompt: base.prompt, sort_order: 0, created_at: base.created_at, updated_at: base.updated_at }], error: null })),
  };
  mocks.client.mockResolvedValue(client);
  return { query, client };
}
const context = { params: Promise.resolve({ id: "saved" }) };
const request = (body: object, method = "POST") => new Request("http://localhost/api/prompt-templates", {
  method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin.mockReturnValue({});
  mocks.prepare.mockImplementation(async (_admin, _owner, images) => {
    const references = images.map((image: typeof base.reference_images[0], index: number) => ({
      name: image.name, mimeType: image.mimeType, size: image.size,
      assetId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      src: `/api/prompt-references/00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    }));
    return { references, preparedReferences: references.map((reference: object, index: number) => ({ index, reference })) };
  });
});

describe("prompt summaries and owned details", () => {
  it("rejects a stale cache owner before querying prompt data", async () => {
    const f = fixture();
    const response = await list(new Request("http://localhost/api/prompt-templates", {
      headers: { "X-Kavero-Owner": "previous-owner" },
    }));
    expect(response.status).toBe(409);
    expect(f.client.from).not.toHaveBeenCalled();
    expect(f.client.rpc).not.toHaveBeenCalled();
  });
  it("binds literal full-library search to the signed-in owner and bounded page", async () => {
    const f = fixture();
    const response = await list(new Request("http://localhost/api/prompt-templates?q=" + encodeURIComponent('quote "%,(query)')));
    expect(response.status).toBe(200);
    expect(f.client.rpc).toHaveBeenCalledWith("search_prompt_summaries", {
      p_user_id: "owner", p_query: 'quote "%,(query)', p_limit: 25, p_sort_order: null, p_created_at: null, p_id: null,
    });
    expect((await response.json()).promptTemplates[0].reference_images).toBeUndefined();
    expect(f.client.from).not.toHaveBeenCalled();
  });
  it("bounds list reads and rejects malformed pagination", async () => {
    const f = fixture();
    expect((await list(new Request("http://localhost/?limit=101"))).status).toBe(400);
    expect(f.client.from).not.toHaveBeenCalled();
    await list();
    expect(f.query.limit).toHaveBeenCalledWith(25);
    expect(f.query.order).toHaveBeenCalledWith("id", { ascending: false });
  });
  it("omits image payloads from the database list selection and response", async () => {
    const f = fixture();
    const response = await list();
    const body = await response.json();
    expect(body.promptTemplates[0].reference_images).toBeUndefined();
    expect(body.promptTemplates[0].name).toBe("Prompt");
    expect(f.query.select.mock.calls[0][0]).not.toContain("reference_images");
    expect(f.query.eq).toHaveBeenCalledWith("user_id", "owner");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("returns unchanged legacy references in an owned detail read", async () => {
    fixture();
    const response = await detail(new Request("http://localhost/"), context);
    expect((await response.json()).promptTemplate.reference_images).toEqual([image]);
  });
  it("denies anonymous details and hides another owner's record", async () => {
    fixture(null);
    expect((await detail(new Request("http://localhost/"), context)).status).toBe(401);
    fixture("other");
    expect((await detail(new Request("http://localhost/"), context)).status).toBe(404);
  });
  it("accepts fourteen references without querying a saved-prompt quota", async () => {
    const f = fixture();
    const response = await create(request({ name: "Fourth prompt", prompt: "Draw.", referenceImages: Array(14).fill(image) }));
    expect(response.status).toBe(200);
    const stored = f.query.insert.mock.calls[0][0].reference_images;
    expect(stored).toHaveLength(14);
    expect(stored[0].assetId).toBeDefined();
    expect(JSON.stringify(stored)).not.toContain("base64");
    expect(f.client.from).toHaveBeenCalledTimes(1);
  });
  it("upgrades a legacy icon and inline image on an explicit version-matched replacement", async () => {
    fixture();
    const loaded = await detail(new Request("http://localhost/"), context);
    const { promptTemplate } = await loaded.json();
    const response = await update(request({
      expectedUpdatedAt: promptTemplate.updated_at,
      thumbnailIcon: { name: "file-text", color: "#abcdef" },
      referenceImages: promptTemplate.reference_images,
    }, "PATCH"), context);
    expect(response.status).toBe(200);
    const saved = (await response.json()).promptTemplate;
    expect(saved.thumbnail_icon).toEqual({ name: "file-text", color: "#abcdef", version: 1 });
    expect(saved.reference_images).toEqual([expect.objectContaining({ name: "legacy.png", assetId: expect.any(String) })]);
    expect(JSON.stringify(saved)).not.toContain("base64");
  });
  it("rejects an unknown icon version before uploading legacy images", async () => {
    fixture();
    const response = await update(request({
      expectedUpdatedAt: base.updated_at,
      thumbnailIcon: { name: "file-text", color: "#abcdef", version: 2 },
      referenceImages: [image],
    }, "PATCH"), context);
    expect(response.status).toBe(400);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("returns the uploaded receipt when a newer edit wins during migration", async () => {
    const f = fixture();
    f.query.maybeSingle.mockResolvedValueOnce({ data: base, error: null }).mockResolvedValueOnce({ data: null, error: null });
    const response = await update(request({ expectedUpdatedAt: base.updated_at, referenceImages: [image] }, "PATCH"), context);
    expect(response.status).toBe(409);
    expect((await response.json()).preparedReferences[0].reference.assetId).toBeDefined();
  });
  it("preserves old references during a text-only edit", async () => {
    const f = fixture();
    const response = await update(request({ name: "Renamed" }, "PATCH"), context);
    expect(f.query.update).toHaveBeenCalledWith({ name: "Renamed" });
    expect((await response.json()).promptTemplate.reference_images).toEqual([image]);
  });
  it("rejects an older client's empty-reference update before it can erase images", async () => {
    const f = fixture();
    const response = await update(request({ name: "Renamed", referenceImages: [] }, "PATCH"), context);
    expect(response.status).toBe(428);
    expect(f.query.update).not.toHaveBeenCalled();
  });
  it("matches the loaded version when replacing references", async () => {
    fixture();
    const fresh = await update(request({ referenceImages: [], expectedUpdatedAt: base.updated_at }, "PATCH"), context);
    expect(fresh.status).toBe(200);
    expect((await fresh.json()).promptTemplate.reference_images).toEqual([]);
    fixture();
    const stale = await update(request({ referenceImages: [], expectedUpdatedAt: "2025-01-01T00:00:00.000Z" }, "PATCH"), context);
    expect(stale.status).toBe(409);
  });
  it("requires authentication and explicit owner filters for writes", async () => {
    fixture(null);
    expect((await update(request({ name: "Name" }, "PATCH"), context)).status).toBe(401);
    const f = fixture();
    await remove(new Request("http://localhost/", { method: "DELETE" }), context);
    expect(f.query.eq).toHaveBeenCalledWith("user_id", "owner");
  });
  it.each(["POST", "PATCH"])("keeps legacy image receipts when %s loses the database acknowledgement", async method => {
    const f = fixture();
    const failure = new Error("connection interrupted");
    if (method === "POST") f.query.single.mockResolvedValueOnce({ status: 0, data: null, error: { message: failure.message, code: "" } });
    else f.query.maybeSingle.mockResolvedValueOnce({ data: base, error: null }).mockRejectedValueOnce(failure);
    const body = { name: "Prompt", prompt: "Draw.", referenceImages: [image] };
    const response = method === "POST"
      ? await create(request(body))
      : await update(request({ ...body, expectedUpdatedAt: base.updated_at }, "PATCH"), context);
    expect(response.status).toBe(503);
    const result = await response.json();
    expect(result.preparedReferences[0].reference.assetId).toBeDefined();
    expect(JSON.stringify(result)).not.toContain("base64");
    expect(result.error).toMatch(/reload/i);
  });
  it("returns reusable upload receipts after a database save failure", async () => {
    const f = fixture();
    f.query.single.mockResolvedValueOnce({ data: null, error: { message: "database unavailable" } });
    const response = await create(request({ name: "Prompt", prompt: "Draw.", referenceImages: [image] }));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.preparedReferences[0].reference.assetId).toBeDefined();
    expect(body.preparedReferences[0].reference.dataUrl).toBeUndefined();
  });
  it("leaves the prompt unchanged when reference storage fails", async () => {
    const f = fixture();
    mocks.prepare.mockRejectedValueOnce(new Error("Storage unavailable"));
    const response = await update(request({
      referenceImages: [image], expectedUpdatedAt: base.updated_at,
    }, "PATCH"), context);
    expect(response.status).toBe(502);
    expect(f.query.update).not.toHaveBeenCalled();
  });
  it("does not upload images for a prompt that is already stale", async () => {
    fixture();
    const response = await update(request({
      referenceImages: [image], expectedUpdatedAt: "2025-01-01T00:00:00.000Z",
    }, "PATCH"), context);
    expect(response.status).toBe(409);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
});
