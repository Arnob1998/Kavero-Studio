import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  onAuthStateChange: vi.fn(),
  unsubscribe: vi.fn(),
  designs: vi.fn(),
  canvas: vi.fn(),
  router: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getUser: mocks.getUser, onAuthStateChange: mocks.onAuthStateChange } }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/canvas" }));
vi.mock("webfontloader", () => ({ default: { load: vi.fn() } }));
vi.mock("@/components/site-nav", () => ({ SiteNav: () => null }));
vi.mock("@/modules/canvas/hooks/use-router", () => ({ useRouter: () => mocks.router() }));
vi.mock("@/modules/canvas/hooks/use-canvas", () => ({
  useCanvasState: () => mocks.canvas(),
}));
vi.mock("@/modules/canvas/hooks/use-designs", () => ({ useDesigns: mocks.designs }));
vi.mock("@/modules/canvas/components/editor", () => ({ Editor: () => null }));
vi.mock("@/modules/canvas/components/home", () => ({ Home: () => <p>Canvas home</p> }));
import { ClientApp } from "./canvas-app";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.designs.mockReturnValue({ loading: false, activeDesign: null, pages: [], recoverableDrafts: [], clearError: vi.fn(), getDraftVersion: vi.fn(), setStorageError: vi.fn() });
  mocks.canvas.mockReturnValue({ canvasWidth: 1080, canvasHeight: 1080, activeCanvasId: null, setCanvasSize: vi.fn() });
  mocks.router.mockReturnValue({ navigate: vi.fn(), designId: null });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    authenticated: true, deploymentProfile: "local-first", drive: { connected: false, reconnectRequired: false },
  })));
});
afterEach(() => vi.unstubAllGlobals());

describe("canvas account lifecycle", () => {
  it("loads page contents for a newly created design before editing", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "owner" } } });
    mocks.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: mocks.unsubscribe } } });
    mocks.router.mockReturnValue({ navigate: vi.fn(), designId: "new-design" });
    const loadDesign = vi.fn();
    mocks.designs.mockReturnValue({
      ...mocks.designs(), activeDesign: { id: "new-design", width: 1080, height: 1080 }, pages: [], loadDesign,
      loadMoreDesigns: vi.fn(), getCanvasSceneSnapshot: vi.fn(),
    });
    render(<ClientApp initialDesignId="new-design" />);
    await waitFor(() => expect(loadDesign).toHaveBeenCalledWith("new-design"));
  });
  it("binds the workspace to auth events and ignores an older getUser response", async () => {
    let auth!: (event: string, session: { user: { id: string } } | null) => void;
    let initial!: (value: unknown) => void;
    mocks.getUser.mockReturnValue(new Promise((resolve) => { initial = resolve; }));
    mocks.onAuthStateChange.mockImplementation((listener) => {
      auth = listener;
      return { data: { subscription: { unsubscribe: mocks.unsubscribe } } };
    });
    const view = render(<ClientApp />);
    await act(async () => auth("SIGNED_IN", { user: { id: "owner-a" } }));
    await screen.findByText("Canvas home");
    expect(mocks.designs.mock.lastCall?.[4]).toBe("owner-a");
    const setCanvasSize = mocks.canvas().setCanvasSize;
    const state = mocks.designs();
    mocks.designs.mockReturnValue({ ...state, activeDesign: { id: "design", width: 1080, height: 1080 } });
    view.rerender(<ClientApp />);
    mocks.canvas.mockReturnValue({ ...mocks.canvas(), canvasWidth: 1400 });
    mocks.designs.mockReturnValue({ ...state, activeDesign: { id: "design", width: 1080, height: 1080, updated_at: "saved" } });
    view.rerender(<ClientApp />);
    expect(setCanvasSize).not.toHaveBeenCalled();
    const firstScope = mocks.designs.mock.lastCall?.[5].writerId;
    await act(async () => auth("SIGNED_IN", { user: { id: "owner-b" } }));
    await waitFor(() => expect(mocks.designs.mock.lastCall?.[4]).toBe("owner-b"));
    expect(mocks.designs.mock.lastCall?.[5].writerId).not.toBe(firstScope);
    await act(async () => initial({ data: { user: { id: "owner-a" } } }));
    expect(mocks.designs.mock.lastCall?.[4]).toBe("owner-b");
    await act(async () => auth("SIGNED_OUT", null));
    expect(mocks.designs.mock.lastCall?.[1]).toBe(false);
    view.unmount();
    expect(mocks.unsubscribe).toHaveBeenCalledOnce();
  });
});
