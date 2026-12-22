import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Home } from "@/modules/canvas/components/home";

const baseProps = {
  designs: [],
  navigate: vi.fn(),
  createDesign: vi.fn(async () => "design-1"),
  deleteDesign: vi.fn(),
  renameDesign: vi.fn(),
  error: null,
  clearError: vi.fn(),
};

function mockAssetsFetch(assets: unknown[] = []) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/canvas/assets") {
      return new Response(JSON.stringify({
        assets,
        usage: { designs: 0, pages: 0, assets: assets.length, assetBytes: 0 },
        limits: {
          canvasJsonBytesPerPage: 1000000,
          driveAssetBytesPerFile: 10000000,
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.startsWith("/api/canvas/assets/") && init?.method === "DELETE") {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Home", () => {
  it("loads another asset page while keeping full-library usage totals", async () => {
    const user = userEvent.setup();
    const asset = (id: string) => ({ id, original_name: id + ".png", content_type: "image/png", size_bytes: 3,
      public_url: "/api/canvas/assets/" + id, drive_status: "available", created_at: "2026-12-12T00:00:00Z" });
    vi.stubGlobal("fetch", vi.fn(async (input) => Response.json(String(input).includes("cursor=")
      ? { assets: [asset("B")], nextCursor: null }
      : { assets: [asset("A")], nextCursor: "next", usage: { designs: 10, pages: 20, assets: 100, assetBytes: 999 } })));
    render(<Home {...baseProps} />);
    await screen.findByText("A.png");
    expect(screen.getByText("100")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete loaded" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more assets" }));
    await screen.findByText("B.png");
    expect(screen.getByText("100")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more assets" })).not.toBeInTheDocument();
  });
  it("deletes only a confirmed loaded selection when more assets exist", async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => Response.json(init?.method === "DELETE"
      ? { ok: true }
      : { assets: [{ id: "A", original_name: "A.png", content_type: "image/png", size_bytes: 3,
        public_url: "/api/canvas/assets/A", drive_status: "available", created_at: "2026-12-12T00:00:00Z" }], nextCursor: "next" }));
    vi.stubGlobal("fetch", fetcher);
    render(<Home {...baseProps} />);
    await screen.findByText("A.png");
    await user.click(screen.getByRole("button", { name: "Delete loaded" }));
    const dialog = screen.getByRole("dialog", { name: "Delete asset forever?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/canvas/assets/A", { method: "DELETE" }));
    const deletes = fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes).toHaveLength(1);
  });
  it("offers a design page without requiring full canvas documents", async () => {
    mockAssetsFetch();
    const more = vi.fn(async () => {});
    const user = userEvent.setup();
    render(<Home {...baseProps} designs={[{
      id: "summary", name: "Summary", width: 1000, height: 1000, thumbnail_url: null,
      created_at: "2026-12-12T00:00:00Z", updated_at: "2026-12-12T00:00:00Z",
    }]} hasMoreDesigns loadMoreDesigns={more} />);
    expect(screen.getByText("Summary")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more designs" }));
    expect(more).toHaveBeenCalledOnce();
  });
  it("sends a large confirmed selection in existing API-sized batches", async () => {
    const user = userEvent.setup();
    const assets = Array.from({ length: 201 }, (_, index) => ({
      id: "asset-" + index, original_name: "Image " + index, content_type: "image/png", size_bytes: 3,
      public_url: "/api/canvas/assets/asset-" + index, drive_status: "available", created_at: "2026-12-12T00:00:00Z",
    }));
    let removed = false;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE") { removed = true; return Response.json({ ok: true }); }
      return Response.json({ assets: removed ? [] : assets, nextCursor: null });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<Home {...baseProps} />);
    await screen.findByText("Image 200");
    await user.click(screen.getByRole("button", { name: "Delete all" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete assets" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const batches = fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE")
      .map(([, init]) => JSON.parse(init!.body as string).assetIds as string[]);
    expect(batches.map((batch) => batch.length)).toEqual([200, 1]);
    expect(new Set(batches.flat()).size).toBe(201);
  }, 15000);
  it("retains only the remaining confirmation after a later deletion batch fails", async () => {
    const user = userEvent.setup();
    const assets = Array.from({ length: 201 }, (_, index) => ({
      id: "asset-" + index, original_name: "Image " + index, content_type: "image/png", size_bytes: 3,
      public_url: "/api/canvas/assets/asset-" + index, drive_status: "available", created_at: "2026-12-12T00:00:00Z",
    }));
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (_input, init) => {
      if (init?.method === "DELETE") {
        calls++;
        return calls === 1 ? Response.json({ ok: true }) : Response.json({ error: "Storage unavailable" }, { status: 502 });
      }
      return Response.json({ assets: calls ? [assets[200]] : assets, nextCursor: null });
    }));
    render(<Home {...baseProps} />);
    await screen.findByText("Image 200");
    await user.click(screen.getByRole("button", { name: "Delete all" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete assets" }));
    await screen.findByText("Deleted 200 selected assets. Storage unavailable");
    expect(screen.getByRole("dialog", { name: "Delete asset forever?" })).toBeInTheDocument();
    expect(calls).toBe(2);
  }, 15000);
  it("renders the Kavero app shell", async () => {
    mockAssetsFetch();
    render(<Home {...baseProps} />);

    expect(screen.getByRole("heading", { name: "Kavero Canvas" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recent" })).toBeInTheDocument();
    expect(screen.getByText("No designs yet")).toBeInTheDocument();
    await screen.findByText("No assets yet");
  });

  it("creates a design and navigates to its editor route", async () => {
    const user = userEvent.setup();
    mockAssetsFetch();
    const props = {
      ...baseProps,
      navigate: vi.fn(),
      createDesign: vi.fn(async () => "design-42"),
    };

    render(<Home {...props} />);
    await screen.findByText("No assets yet");
    await user.click(screen.getByRole("button", { name: /New design/i }));

    expect(props.createDesign).toHaveBeenCalledTimes(1);
    expect(props.navigate).toHaveBeenCalledWith("/design/design-42");
  });

  it("confirms asset deletion with the themed dialog", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.fn();
    vi.stubGlobal("confirm", confirmSpy);
    const fetchMock = mockAssetsFetch([
      {
        id: "asset-1",
        original_name: "poster.png",
        content_type: "image/png",
        size_bytes: 2048,
        public_url: "/api/canvas/assets/asset-1",
        drive_web_view_link: null,
        drive_status: "available",
        last_used_at: "2026-01-01T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ]);

    render(<Home {...baseProps} />);

    await screen.findByText("poster.png");
    await user.click(screen.getByTitle("Delete forever"));

    expect(confirmSpy).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Delete asset forever?" });
    expect(dialog).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Delete forever" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/canvas/assets/asset-1", { method: "DELETE" });
    });
  });

  it("renders available asset previews with canvas asset content URLs", async () => {
    mockAssetsFetch([
      {
        id: "asset-1",
        original_name: "poster.png",
        content_type: "image/png",
        size_bytes: 2048,
        public_url: "/api/canvas/assets/asset-1",
        drive_file_id: "drive-file-1",
        drive_web_view_link: null,
        drive_status: "available",
        storage_ref: {
          providerId: "google-drive",
          kind: "connected",
          purpose: "canvas-asset",
          objectKey: "drive-file-1",
          externalId: "drive-file-1",
          status: "available",
          version: 1,
        },
        storage_status: "available",
        last_used_at: "2026-01-01T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ]);
    const { container } = render(<Home {...baseProps} />);

    await screen.findByText("poster.png");

    expect(container.querySelector('img[src="/api/canvas/assets/asset-1"]')).toBeInTheDocument();
  });

  it("suppresses previews for provider-neutral unavailable assets", async () => {
    mockAssetsFetch([
      {
        id: "asset-1",
        original_name: "poster.png",
        content_type: "image/png",
        size_bytes: 2048,
        public_url: "/api/canvas/assets/asset-1",
        drive_file_id: "drive-file-1",
        drive_web_view_link: null,
        drive_status: "available",
        storage_ref: {
          providerId: "google-drive",
          kind: "connected",
          purpose: "canvas-asset",
          objectKey: "drive-file-1",
          externalId: "drive-file-1",
          status: "unavailable",
          version: 1,
        },
        storage_status: "unavailable",
        last_used_at: "2026-01-01T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ]);
    const { container } = render(<Home {...baseProps} />);

    await screen.findByText("poster.png");

    expect(screen.getByText("Image unavailable")).toBeInTheDocument();
    expect(container.querySelector('img[src="/api/canvas/assets/asset-1"]')).not.toBeInTheDocument();
  });
});
