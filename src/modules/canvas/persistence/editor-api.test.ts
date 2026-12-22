import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./editor-api";
import { CANVAS_JSON_MAX_BYTES, CANVAS_CAPACITY_MESSAGE } from "@/lib/canvas/limits";

describe("api", () => {
  it("rejects oversized UTF-8 canvas content before sending and keeps the recovery instruction", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    await expect(api("PUT", "/api/pages/page", { canvas_json: "é".repeat(CANVAS_JSON_MAX_BYTES / 2 + 1) }))
      .rejects.toMatchObject({ status: 413, message: CANVAS_CAPACITY_MESSAGE });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns typed JSON for successful responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ id: "design-1" }))
    );

    await expect(api<{ id: string }>("GET", "/canvas/api/designs/design-1")).resolves.toEqual({
      id: "design-1",
    });
  });

  it("throws the API error message for failed responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "Not found" }, { status: 404 }))
    );

    await expect(api("GET", "/canvas/api/designs/missing")).rejects.toThrow("Not found");
  });

  it("binds requests to the owner of the workspace", async () => {
    const fetchMock = vi.fn(async () => Response.json({ error: "Unauthorized" }, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api("PUT", "/api/pages/page", {}, "owner-a")).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledWith("/api/pages/page", expect.objectContaining({
      headers: { "X-Kavero-Owner": "owner-a", "Content-Type": "application/json" },
    }));
  });
});
