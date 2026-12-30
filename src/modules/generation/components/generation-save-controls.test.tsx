import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GenerationSaveControls } from "./generation-save-controls";
import type { GenerationRun } from "../types";
const run = { id:"run",prompt:"Design",model:"model",modelLabel:"Model",kind:"image",images:[{id:"output-b",variant:2,mimeType:"image/png",dataUrl:"data:image/png;base64,AQID"}],text:"",referenceImages:[],createdAt:"2026-12-13",settings:{model:"model",count:"1",quality:"auto",background:"auto",thinking:"auto",aspect:"auto",providerQuality:"auto"},warnings:[],saveRecovery:{ownerId:"owner",batchId:"batch",outputs:[{imageId:"image-a",outputId:"output-a",state:"saved"},{imageId:"image-b",outputId:"output-b",state:"failed"}]}} as GenerationRun;
beforeEach(()=>vi.stubGlobal("fetch",vi.fn()));afterEach(()=>vi.unstubAllGlobals());

it.each([
  [503, { imageId: "image-b", outputId: "output-b", state: "saved" }],
  [202, { imageId: "image-b", outputId: "output-b", state: "saved" }],
  [200, { imageId: "image-b", outputId: "output-b", state: "deleted" }],
  [200, { imageId: "image-b", outputId: "output-a", state: "saved" }],
  [200, { imageId: "image-a", outputId: "output-b", state: "saved" }],
  [200, { imageId: "image-b", outputId: "output-b", state: "unknown" }],
] as const)("retains the original output for an inconsistent receipt (%i, %o)", async (status, save) => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ save }, { status }));
  const change = vi.fn();
  render(<GenerationSaveControls run={run} ownerId="owner" onChange={change} />);
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await screen.findByText("Saving could not be confirmed.");
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Retry save" })).toBeEnabled();
});

it.each([false, true])("uses the failed output's bytes in a mixed batch (reversed images: %s)", async reversed => {
  const saved = { ...run.images[0], id: "output-a", variant: 1, dataUrl: "data:image/png;base64,BAUG" };
  const images = reversed ? [run.images[0], saved] : [saved, run.images[0]];
  const mixed: GenerationRun = { ...run, images, settings: { ...run.settings, count: "2" } };
  const change = vi.fn();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    save: { imageId: "image-b", outputId: "output-b", state: "saved" },
  }));
  render(<GenerationSaveControls run={mixed} ownerId="owner" onChange={change} />);
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await waitFor(() => expect(change).toHaveBeenCalled());
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/generation-saves/image-b", expect.objectContaining({
    method: "POST", body: JSON.stringify({ dataUrl: "data:image/png;base64,AQID" }),
  }));
  expect(change.mock.calls[0][0].saveRecovery.outputs).toEqual([
    { imageId: "image-a", outputId: "output-a", state: "saved" },
    { imageId: "image-b", outputId: "output-b", state: "saved" },
  ]);
});

it("retries only the unsaved output by its stable mapping, preserving bytes",async()=>{vi.mocked(fetch).mockResolvedValueOnce(Response.json({save:{imageId:"image-b",outputId:"output-b",state:"saved"}}));const change=vi.fn();render(<GenerationSaveControls run={run} ownerId="owner" onChange={change}/>);fireEvent.click(screen.getByRole("button",{name:"Retry save"}));await waitFor(()=>expect(change).toHaveBeenCalled());expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/generation-saves/image-b",expect.objectContaining({method:"POST",body:JSON.stringify({dataUrl:"data:image/png;base64,AQID"})}));expect(change.mock.calls[0][0].images).toBe(run.images);expect(change.mock.calls[0][0].saveRecovery.outputs.map((row:{state:string})=>row.state)).toEqual(["saved","saved"]);});
it("never shows another account's recovery controls",()=>{render(<GenerationSaveControls run={run} ownerId="another-owner" onChange={vi.fn()}/>);expect(screen.queryByRole("button",{name:"Retry save"})).not.toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();});
it("keeps the output available and explains an unconfirmed save",async()=>{vi.mocked(fetch).mockResolvedValueOnce(Response.json({save:{imageId:"image-b",outputId:"output-b",state:"failed"},error:"Restore the original Google account."},{status:503}));render(<GenerationSaveControls run={run} ownerId="owner" onChange={vi.fn()}/>);fireEvent.click(screen.getByRole("button",{name:"Retry save"}));await screen.findByText("Restore the original Google account.");expect(screen.getByRole("button",{name:"Retry save"})).toBeEnabled();});
it("shows confirmed completion without another save request",()=>{render(<GenerationSaveControls run={{...run,saveRecovery:{...run.saveRecovery!,outputs:run.saveRecovery!.outputs.map(row=>({...row,state:"saved"}))}}} ownerId="owner" onChange={vi.fn()}/>);expect(screen.getByText("Saved to Gallery")).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Retry save"})).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Dismiss save notice"})).toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();});

it("does not suggest retrying a save that was deliberately removed from Gallery",async()=>{vi.mocked(fetch).mockResolvedValueOnce(Response.json({save:{imageId:"image-b",outputId:"output-b",state:"deleted"}},{status:410}));const change=vi.fn();render(<GenerationSaveControls run={run} ownerId="owner" onChange={change}/>);fireEvent.click(screen.getByRole("button",{name:"Retry save"}));await waitFor(()=>expect(change).toHaveBeenCalled());expect(change.mock.calls[0][0].saveRecovery.outputs[1].state).toBe("deleted");expect(screen.queryByText("This save is not complete. Try again shortly.")).not.toBeInTheDocument();});

it.each(["pending", "saving", "missing", "duplicate"])("keeps %s confirmations out of the retry path", state => {
  const row = run.saveRecovery!.outputs[1]!;
  const outputs = state === "missing" ? [] : state === "duplicate" ? [row, row] : [{ ...row, state }];
  render(<GenerationSaveControls run={{ ...run, saveRecovery: { ...run.saveRecovery!, outputs } } as GenerationRun} ownerId="owner" onChange={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
  expect(screen.getByText(/unconfirmed/i)).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});

it("checks a lost save response before retrying its original bytes", async () => {
  const save = { ...run.saveRecovery!.outputs[1], state: "saved" };
  vi.mocked(fetch).mockRejectedValueOnce(new Error("Connection lost")).mockResolvedValueOnce(Response.json({ save }));
  const change = vi.fn();
  render(<GenerationSaveControls run={run} ownerId="owner" onChange={change} />);
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await screen.findByText("Connection lost");
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await waitFor(() => expect(change).toHaveBeenCalled());
  expect(vi.mocked(fetch).mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "GET"]);
});

it("revalidates a restored failure and never overwrites an in-progress save", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ save: { ...run.saveRecovery!.outputs[1], state: "saving" } }));
  render(<GenerationSaveControls run={{ ...run, restoredDraft: true }} ownerId="owner" onChange={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await screen.findByText("Saving could not be confirmed.");
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/generation-saves/image-b", expect.objectContaining({ method: "GET" }));
});

it("does not announce completion when an entire variant is unconfirmed", () => {
  const partial = { ...run, settings: { ...run.settings, count: "2" }, saveRecovery: {
    ...run.saveRecovery!, outputs: [{ ...run.saveRecovery!.outputs[1], state: "saved" }] } } as GenerationRun;
  render(<GenerationSaveControls run={partial} ownerId="owner" onChange={vi.fn()} />);
  expect(screen.getByText("Save unconfirmed")).toBeInTheDocument();
  expect(screen.queryByText("Saved to Gallery")).toBeNull();
});

it("does not offer save actions when the run and its receipt disagree about ownership", () => {
  render(<GenerationSaveControls run={{ ...run, ownerId: "different" }} ownerId="owner" onChange={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
