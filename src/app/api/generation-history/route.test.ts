// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: mocks, from: mocks.from }) }));
const query = {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), abortSignal: vi.fn(),
};
const request = (params = "", owner = "owner") => GET(new Request("http://localhost/api/generation-history" + params,
  { headers: { "X-Kavero-Owner": owner } }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "owner" } } });
  mocks.from.mockReturnValue(query);
});

it("rejects a stale account and malformed filters before executing a query", async () => {
  expect((await request("", "other")).status).toBe(409);
  expect((await request("?id=bad")).status).toBe(400);
  expect((await request("?parent=abc,anything")).status).toBe(400);
  expect(query.abortSignal).not.toHaveBeenCalled();
});

it("paginates tied timestamps by ID and scopes both tables to the account", async () => {
  const time = "2026-12-22T10:00:00.123456+00:00";
  const data = Array.from({ length: 21 }, (_, index) => ({
    id: "11111111-1111-4111-8111-" + String(100000000021 - index), created_at: time, settings: {},
    model_id: "unknown", generated_images: [{ id: "saved", variant: 1 }], reference_images: [],
  }));
  query.abortSignal.mockResolvedValue({ data });
  const response = await request();
  expect(response.headers.get("cache-control")).toContain("no-store");
  const page = await response.json();
  expect(page.runs).toHaveLength(20);
  expect(page.next).toEqual({ id: data[19].id, time });
  expect(query.eq).toHaveBeenCalledWith("user_id", "owner");
  expect(query.eq).toHaveBeenCalledWith("generated_images.user_id", "owner");
  expect((await request("?" + new URLSearchParams(page.next))).status).toBe(200);
  expect(query.or).toHaveBeenCalledWith(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${data[19].id})`);
});
