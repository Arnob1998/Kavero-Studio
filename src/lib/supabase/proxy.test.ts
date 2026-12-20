// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ claims: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: mocks.claims } }) }));
vi.mock("./url", () => ({ getSupabaseAuthCookieName: () => "fixture", requireServerSupabaseUrl: () => "http://localhost" }));
import { updateSession } from "./proxy";
beforeEach(() => { vi.clearAllMocks(); mocks.claims.mockResolvedValue({ data: { claims: null } }); });
it("lets expired recovery sessions reach the page's recovery flow", async () => {
  const response = await updateSession(new NextRequest("http://localhost/auth/reset-password", { headers: { accept: "text/html" } }));
  expect(response.status).toBe(200);
  expect(response.headers.get("location")).toBeNull();
});
it("continues to reject unauthenticated protected requests", async () => {
  const response = await updateSession(new NextRequest("http://localhost/api/generate"));
  expect(response.status).toBe(401);
});
