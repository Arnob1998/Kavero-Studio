import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useSaveRecovery } from "./use-save-recovery";
import type { GenerationRun } from "../types";
const mocks=vi.hoisted(()=>({load:vi.fn(),keep:vi.fn(),listener:null as null|((event:string,session:{user:{id:string}}|null)=>void)}));
vi.mock("../persistence/pending-output-store",()=>({keepPendingOutput:mocks.keep,loadPendingOutputs:mocks.load}));
vi.mock("@/lib/supabase/client",()=>({createClient:()=>({auth:{onAuthStateChange:(listener:typeof mocks.listener)=>{mocks.listener=listener;return{data:{subscription:{unsubscribe:vi.fn()}}};}}})}));
beforeEach(()=>{vi.stubGlobal("fetch",vi.fn(async()=>Response.json({ownerId:"owner-a"})));mocks.load.mockReset().mockResolvedValue([]);mocks.keep.mockReset().mockResolvedValue(undefined);});afterEach(()=>vi.unstubAllGlobals());
it("invalidates private recovery data immediately when the account changes",async()=>{const change=vi.fn();const run={saveRecovery:{ownerId:"owner-a",batchId:"batch",outputs:[{state:"failed"}]}} as unknown as GenerationRun;const hook=renderHook(()=>useSaveRecovery(true,run,change));await waitFor(()=>expect(hook.result.current.owner).toBe("owner-a"));vi.mocked(fetch).mockImplementationOnce(async()=>new Promise(()=>{}));act(()=>mocks.listener?.("SIGNED_OUT",null));expect(change).toHaveBeenCalledWith(null);expect(hook.result.current.owner).toBeNull();expect(hook.result.current.drafts).toEqual([]);});
it("does not display a late result from the previous account's IndexedDB read",async()=>{let finishA:((rows:GenerationRun[])=>void)|undefined;mocks.load.mockImplementationOnce(()=>new Promise(resolve=>finishA=resolve));const hook=renderHook(()=>useSaveRecovery(true,null,vi.fn()));await waitFor(()=>expect(finishA).toBeDefined());vi.mocked(fetch).mockResolvedValueOnce(Response.json({ownerId:"owner-b"}));mocks.load.mockResolvedValueOnce([]);act(()=>mocks.listener?.("SIGNED_IN",{user:{id:"owner-b"}}));await waitFor(()=>expect(hook.result.current.owner).toBe("owner-b"));await act(async()=>finishA?.([{id:"private-a"} as GenerationRun]));expect(hook.result.current.drafts).toEqual([]);});
it("retains owned received bytes even when save registration produced no receipt",async()=>{
  const run={ownerId:"owner-a",submissionId:"original-submission",images:[{id:"image",dataUrl:"data:image/png;base64,AQID"}]} as GenerationRun;
  renderHook(()=>useSaveRecovery(true,run,vi.fn()));
  await waitFor(()=>expect(mocks.keep).toHaveBeenCalledWith("owner-a",run));
});
it("never retains download-only output for another account",async()=>{
  const run={ownerId:"owner-b",submissionId:"original-submission",images:[{id:"image",dataUrl:"data:image/png;base64,AQID"}]} as GenerationRun;
  const change=vi.fn(), hook=renderHook(()=>useSaveRecovery(true,run,change));
  await waitFor(()=>expect(hook.result.current.owner).toBe("owner-a"));
  expect(change).toHaveBeenCalledWith(null);
  expect(mocks.keep).not.toHaveBeenCalled();
});

it("keeps receipt-less originals hidden after sign-out even if the server still reports the previous owner", async () => {
  const draft = { id: "run", ownerId: "owner-a", submissionId: "batch",
    images: [{ id: "image", dataUrl: "data:image/png;base64,AQID" }] } as GenerationRun;
  mocks.load.mockResolvedValue([draft]);
  const change = vi.fn();
  const hook = renderHook(() => useSaveRecovery(true, draft, change));
  await waitFor(() => expect(hook.result.current.drafts).toHaveLength(1));
  await act(async () => {
    mocks.listener?.("SIGNED_OUT", null);
    window.dispatchEvent(new Event("focus"));
  });
  expect(change).toHaveBeenCalledWith(null);
  expect(hook.result.current.owner).toBeNull();
  expect(hook.result.current.drafts).toEqual([]);
});

it("restores a download-only draft by submission ID and refuses a stale selection after logout", async () => {
  const draft = { id: "run", ownerId: "owner-a", submissionId: "original", prompt: "Landscape",
    images: [{ id: "image", dataUrl: "data:image/png;base64,AQID" }] } as GenerationRun;
  mocks.load.mockResolvedValue([draft]);
  const hook = renderHook(() => useSaveRecovery(true, null, vi.fn()));
  await waitFor(() => expect(hook.result.current.drafts).toHaveLength(1));
  const { drafts, restoreDraft } = hook.result.current;
  expect(drafts).toEqual([{ key: "original", prompt: "Landscape" }]);
  expect(restoreDraft("original")).toEqual({ ...draft, restoredDraft: true });
  expect(restoreDraft("run")).toBeNull();
  act(() => mocks.listener?.("SIGNED_OUT", null));
  expect(restoreDraft("original")).toBeNull();
});

it("ignores a late save update with the right batch but a different submission or owner", async () => {
  const run = { id: "draft", ownerId: "owner-a", submissionId: "batch", images: [{ id: "one" }],
    saveRecovery: { ownerId: "owner-a", batchId: "batch", outputs: [] } } as unknown as GenerationRun;
  const change = vi.fn();
  const hook = renderHook(() => useSaveRecovery(true, run, change));
  await waitFor(() => expect(hook.result.current.owner).toBe("owner-a"));
  hook.result.current.updateRun({ ...run, submissionId: "unrelated" });
  hook.result.current.updateRun({ ...run, ownerId: "owner-b" });
  expect(change).not.toHaveBeenCalled();
  hook.result.current.updateRun(run);
  expect(change).toHaveBeenCalledExactlyOnceWith(run);
});

function pendingDraft(ownerId: string, submissionId: string) {
  return { ownerId, submissionId, prompt: submissionId, images: [{ id: "image" }] } as GenerationRun;
}

it("keeps a newly retained draft when an older focus refresh finishes last", async () => {
  const draft = pendingDraft("owner-a", "landscape");
  const change = vi.fn();
  const hook = renderHook(({ run }) => useSaveRecovery(true, run, change), {
    initialProps: { run: null as GenerationRun | null },
  });
  await waitFor(() => expect(hook.result.current.owner).toBe("owner-a"));
  const early = Promise.withResolvers<GenerationRun[]>();
  mocks.load.mockReturnValueOnce(early.promise).mockResolvedValueOnce([draft]);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(mocks.load).toHaveBeenCalledTimes(2);
  hook.rerender({ run: draft });
  await waitFor(() => expect(hook.result.current.drafts).toHaveLength(1));
  await act(async () => { early.resolve([]); });
  expect(hook.result.current.restoreDraft("landscape")).toMatchObject({ prompt: "landscape" });
});

it("keeps the picker stable on refresh and reloads each returning account's own draft", async () => {
  const a = pendingDraft("owner-a", "mountains");
  const b = pendingDraft("owner-b", "sea");
  mocks.load.mockImplementation(async (owner: string) => owner === "owner-a" ? [a] : [b]);
  const hook = renderHook(() => useSaveRecovery(true, null, vi.fn()));
  await waitFor(() => expect(hook.result.current.drafts).toEqual([{ key: "mountains", prompt: "mountains" }]));

  const refresh = Promise.withResolvers<GenerationRun[]>();
  mocks.load.mockReturnValueOnce(refresh.promise);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(hook.result.current.restoreDraft("mountains")).toMatchObject({ prompt: "mountains" });

  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ownerId: "owner-b" }));
  act(() => mocks.listener?.("SIGNED_IN", { user: { id: "owner-b" } }));
  expect(hook.result.current.drafts).toEqual([]);
  await waitFor(() => expect(hook.result.current.drafts).toEqual([{ key: "sea", prompt: "sea" }]));
  expect(hook.result.current.restoreDraft("mountains")).toBeNull();

  act(() => mocks.listener?.("SIGNED_OUT", null));
  expect(hook.result.current.drafts).toEqual([]);
  act(() => mocks.listener?.("SIGNED_IN", { user: { id: "owner-a" } }));
  await waitFor(() => expect(hook.result.current.drafts).toEqual([{ key: "mountains", prompt: "mountains" }]));
  await act(async () => { refresh.resolve([]); });
  expect(hook.result.current.restoreDraft("mountains")).toMatchObject({ restoredDraft: true });
  expect(hook.result.current.restoreDraft("sea")).toBeNull();
  expect(mocks.keep).not.toHaveBeenCalled();
});

it("clears a temporary picker error on recovery but keeps a failed write warning", async () => {
  const draft = pendingDraft("owner-a", "city");
  const change = vi.fn();
  mocks.load.mockRejectedValueOnce(new Error("temporarily unavailable"));
  const hook = renderHook(({ run }) => useSaveRecovery(true, run, change), {
    initialProps: { run: null as GenerationRun | null },
  });
  await waitFor(() => expect(hook.result.current.retentionError).toMatch(/unavailable/));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(hook.result.current.retentionError).toBeNull();

  mocks.keep.mockRejectedValueOnce(new Error("storage full"));
  hook.rerender({ run: draft });
  await waitFor(() => expect(hook.result.current.retentionError).toMatch(/could not keep/));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(hook.result.current.retentionError).toMatch(/could not keep/);
});
