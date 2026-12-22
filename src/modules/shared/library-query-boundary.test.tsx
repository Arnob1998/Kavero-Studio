import { act, render, screen, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const auth = vi.hoisted(() => ({ listener: undefined as undefined | ((event: string, session: { user: { id: string } } | null) => void) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { onAuthStateChange: (listener: typeof auth.listener) => { auth.listener = listener; return { data: { subscription: { unsubscribe: vi.fn() } } }; } } }) }));
import { LibraryQueryBoundary, useLibraryOwner } from "./library-query-boundary";
import { readLibrary, clearLibraryCache } from "./library-query-cache";
function Owner() { const { ownerId } = useLibraryOwner(); return <p>{ownerId === undefined ? "verifying" : ownerId ?? "signed out"}</p>; }
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ownerId: "a" }))); });
afterEach(() => { cleanup(); clearLibraryCache(); vi.unstubAllGlobals(); });
it("uses server-verified identity and cancels private queries immediately on signout", async () => {
  render(<LibraryQueryBoundary><Owner /></LibraryQueryBoundary>);
  await screen.findByText("a"); let release!: (value: string) => void, signal!: AbortSignal;
  const pending = readLibrary("a", "designs", [], s => { signal = s!; return new Promise<string>(resolve => { release = resolve; }); });
  const rejected = expect(pending).rejects.toBeDefined();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ownerId: null }));
  act(() => auth.listener?.("SIGNED_OUT", null)); expect(signal.aborted).toBe(true); release("old"); await rejected;
  await screen.findByText("signed out");
});
it("rejects a late identity response after switching accounts", async () => {
  let finish!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<LibraryQueryBoundary><Owner /></LibraryQueryBoundary>);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ownerId: "b" }));
  act(() => auth.listener?.("SIGNED_IN", { user: { id: "b" } })); await screen.findByText("b");
  await act(async () => finish(Response.json({ ownerId: "a" }))); expect(screen.queryByText("a")).not.toBeInTheDocument();
});
it("focus revalidates identity without refetching a fresh library page", async () => {
  render(<LibraryQueryBoundary><Owner /></LibraryQueryBoundary>); await screen.findByText("a");
  const read = vi.fn(async () => "summary"); await readLibrary("a", "designs", [], read);
  act(() => window.dispatchEvent(new Event("focus"))); await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await readLibrary("a", "designs", [], read); expect(read).toHaveBeenCalledOnce();
});
it("clears cached data on identity failure and recovers the same account with a fresh read", async () => {
  render(<LibraryQueryBoundary><Owner /></LibraryQueryBoundary>); await screen.findByText("a");
  const read = vi.fn(async () => "summary");
  await readLibrary("a", "designs", [], read);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 503 }));
  act(() => window.dispatchEvent(new Event("focus")));
  await screen.findByText("signed out");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ownerId: "a" }));
  act(() => window.dispatchEvent(new Event("kavero:session-recovered")));
  await screen.findByText("a");
  await readLibrary("a", "designs", [], read);
  expect(read).toHaveBeenCalledTimes(2);
});
