import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getBrowserImageModels } from "@/modules/model-providers/image-browser";
import { GeneratePage } from "./generate-page";

const session = vi.hoisted(() => ({ ownerId: "first", eligible: true, plan: "" }));
vi.mock("@/components/site-nav", () => ({ SiteNav: () => null }));
vi.mock("@/modules/shared/library-query-boundary", () => ({ useLibraryOwner: () => session }));
vi.mock("@/modules/model-providers/browser-settings", () => ({ useModelProviderSettings: () => {
  const image = getBrowserImageModels("standalone-generate")[0];
  const chat = { modelAlias: "chat", displayLabel: "Assistant", availability: { active: true },
    capabilities: { sequencePlanner: { eligible: session.eligible } } };
  return { settings: { selected: { imageGenerationModelAlias: image.modelAlias, chatOrchestrationModelAlias: "chat" },
    chatgpt: session.plan ? { id: session.plan, models: [{ name: "Plan model", slug: "plan-model" }] } : undefined,
    catalog: [chat] }, activeModels: (slot: string) => slot === "imageGeneration" ? [image] : [chat] };
} }));
const planner = vi.fn();
const button = (name: string) => screen.getByRole("button", { name });
const prompt = () => screen.getByRole("textbox", { name: "Prompt" });
const type = (value: string) => fireEvent.change(prompt(), { target: { value } });
const switchTo = (mode: string) => fireEvent.click(button(mode));
const plan = {
  title: "Launch", sequenceType: "carousel", countRationale: "Two frames tell the story.",
  sharedRules: { style: "Clean", subject: null, character: null, product: null, palette: null, typography: null, composition: null },
  frames: [1,2].map(n => ({ id: "frame-" + n, purpose: "Show angle " + n, prompt: "Show the product from angle " + n, referenceIds: [], dependencies: [] })),
  warnings: [], assumptions: [],
};
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  session.ownerId = "first"; session.eligible = true; session.plan = "";
  planner.mockReset().mockImplementation(async () => Response.json({ plan }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/sequence/plan") return planner(JSON.parse(String(init?.body)));
    return Response.json({ authenticated: true, ownerId: session.ownerId, templates: [], prompts: [], runs: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps independent prompts, approved frame edits and the call budget through switches", { timeout: 15_000 }, async () => {
  render(<GeneratePage />);
  type("image brief");
  switchTo("Sequence");
  expect(prompt()).toHaveValue("");
  type("sequence brief");
  switchTo("Plan sequence");
  await screen.findByDisplayValue("Launch");
  fireEvent.change(screen.getByDisplayValue("Launch"), { target: { value: "Edited title" } });
  switchTo("Approve plan");
  expect(button("Plan approved")).toBeDisabled();
  switchTo("Image");
  expect(prompt()).toHaveValue("image brief");
  type("edited image brief");
  switchTo("Sequence");
  expect(prompt()).toHaveValue("sequence brief");
  await waitFor(() => expect(screen.getByDisplayValue("Edited title")).toBeVisible());
  expect(button("Plan approved")).toBeDisabled();
  expect(screen.getByText(/1 \/ 3 planner calls/)).toBeVisible();
  expect(planner).toHaveBeenCalledOnce();
});

it("copies a suggested brief only on request and clears both drafts on account change", () => {
  const view = render(<GeneratePage />);
  type("Launch storyboard");
  fireEvent.click(screen.getByRole("button", { name: /Enable Sequence/ }));
  expect(prompt()).toHaveValue("Launch storyboard");
  type("new story");
  switchTo("Image");
  expect(prompt()).toHaveValue("Launch storyboard");
  session.ownerId = "second";
  view.rerender(<GeneratePage />);
  expect(prompt()).toHaveValue("");
  switchTo("Sequence");
  expect(prompt()).toHaveValue("");
});

it("prevents duplicate planner calls through both entry points and unlocks after failure", async () => {
  let finish!: (response: Response) => void;
  planner.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<GeneratePage />);
  switchTo("Sequence"); type("a brief");
  const create = button("Create sequence plan");
  switchTo("Plan sequence");
  fireEvent.click(create);
  await waitFor(() => expect(planner).toHaveBeenCalledOnce());
  expect(button("Image")).toBeDisabled();
  finish(Response.json({ error: "Temporary problem" }, { status: 503 }));
  await screen.findByText("Temporary problem");
  switchTo("Image"); switchTo("Sequence");
  expect(prompt()).toHaveValue("a brief");
  expect(screen.getByText(/1 \/ 3 planner calls/)).toBeVisible();
});

it("disables both planning entry points for an incompatible planner", () => {
  session.eligible = false;
  render(<GeneratePage />);
  switchTo("Sequence"); type("a brief");
  expect(button("Plan sequence")).toBeDisabled();
  expect(button("Create sequence plan")).toBeDisabled();
  expect(planner).not.toHaveBeenCalled();
});

it("retains each aspect ratio and keeps the Image variation count out of Sequence", async () => {
  render(<GeneratePage />);
  switchTo("Aspect ratio");
  fireEvent.click(screen.getByRole("button", { name: /9:16/ }));
  switchTo("Sequence");
  expect(button("Aspect ratio")).toHaveAttribute("aria-description", "9:16");
  expect(screen.queryByRole("button", { name: "Images per run" })).toBeNull();
  type("sequence brief");
  switchTo("Plan sequence");
  await screen.findByDisplayValue("Launch");
  switchTo("Approve plan");
  switchTo("Aspect ratio");
  fireEvent.click(screen.getByRole("button", { name: /16:9/ }));
  expect(button("Approve plan")).toBeEnabled();
  switchTo("Image");
  expect(button("Aspect ratio")).toHaveAttribute("aria-description", "9:16");
  expect(button("Images per run")).toBeEnabled();
  switchTo("Sequence");
  expect(button("Aspect ratio")).toHaveAttribute("aria-description", "16:9");
  expect(planner).toHaveBeenCalledOnce();
});

it("only clears a spent draft on explicit confirmation without another planner request", async () => {
  render(<GeneratePage />);
  type("preserve me");
  switchTo("Sequence");
  type("story");
  planner.mockImplementation(async () => Response.json({ error: "Planner busy" }, { status: 503 }));
  for (let n = 1; n <= 3; n++) {
    switchTo("Plan sequence");
    await screen.findByText("Planner busy");
    await waitFor(() => expect(button("Image")).toBeEnabled());
    switchTo("Image"); switchTo("Sequence");
    expect(screen.getByText(new RegExp(n + " / 3 planner calls"))).toBeInTheDocument();
  }
  switchTo("New sequence");
  switchTo("Keep current sequence");
  await waitFor(() => expect(button("New sequence")).toBeEnabled());
  expect(prompt()).toHaveValue("story");
  switchTo("New sequence");
  switchTo("Start new sequence");
  await waitFor(() => expect(prompt()).toHaveValue(""));
  expect(screen.getByText(/0 \/ 3 planner calls/)).toBeInTheDocument();
  expect(planner).toHaveBeenCalledTimes(3);
  switchTo("Image");
  expect(prompt()).toHaveValue("preserve me");
});

it("retains the original reference and its role when the other mode removes its copy", async () => {
  const view = render(<GeneratePage />);
  type("carousel");
  fireEvent.change(view.container.querySelector('input[type="file"][multiple]')!, {
    target: { files: [new File(["x"], "original.png", { type: "image/png" })] },
  });
  await screen.findByRole("button", { name: "Preview original.png" });
  fireEvent.click(screen.getByRole("button", { name: /Enable Sequence/ }));
  const role = screen.getByRole("combobox");
  fireEvent.change(role, { target: { value: "product" } });
  switchTo("Image");
  switchTo("Remove all reference images");
  switchTo("Sequence");
  expect(screen.getByRole("combobox")).toHaveValue("product");
  switchTo("Plan sequence");
  await waitFor(() => expect(planner).toHaveBeenCalledOnce());
  expect(planner.mock.calls[0][0].references).toMatchObject([{ label: "original.png", role: "product" }]);
});

it("keeps edited frames on a failed replan and requires a fresh approval", async () => {
  render(<GeneratePage />);
  switchTo("Sequence"); type("Launch sequence");
  switchTo("Plan sequence");
  fireEvent.change(await screen.findByDisplayValue("Launch"), { target: { value: "My edit" } });
  switchTo("Approve plan");
  planner.mockResolvedValueOnce(Response.json({ error: "Planner unavailable" }, { status: 503 }));
  switchTo("Plan sequence");
  switchTo("Plan again");
  await screen.findByText("Planner unavailable");
  expect(screen.getByDisplayValue("My edit")).toBeInTheDocument();
  expect(button("Approve plan")).toBeEnabled();
  expect(planner).toHaveBeenCalledTimes(2);
});

it("restores an interrupted run without taking over a new image draft or dispatching a frame", async () => {
  localStorage.setItem("kavero-recent-sequence-id", "saved");
  const revision = { ...plan, id: "revision", revision: 2, goal: "Earlier sequence", references: [],
    imageModelAlias: getBrowserImageModels("standalone-generate")[0].modelAlias,
    frames: plan.frames.map((frame, n) => ({ ...frame, position: n + 1, dependencies: [], status: "pending", attemptIds: [] })),
  };
  const saved = { id: "saved", version: 9, planRevisions: [revision], attempts: [], outputs: [],
    execution: { status: "running", activePlanRevisionId: "revision", plannerCallsUsed: 2, imageCallsUsed: 1 } };
  const normal = fetch;
  const actions: string[] = [];
  let finish!: () => void;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/sequence/runs?id=saved") {
      await new Promise<void>(resolve => { finish = resolve; });
      return Response.json({ sequence: saved });
    }
    if (url === "/api/sequence/runs") {
      const body = JSON.parse(String(init?.body));
      actions.push(body.action);
      return Response.json({ sequence: { ...saved, version: 10, execution: { ...saved.execution, status: "cancelled" } } });
    }
    return normal(url, init);
  }));
  render(<GeneratePage />);
  await waitFor(() => expect(finish).toBeDefined());
  type("My new image");
  await act(async () => { finish(); });
  expect(prompt()).toHaveValue("My new image");
  switchTo("Sequence");
  expect(prompt()).toHaveValue("Earlier sequence");
  expect(screen.getByText(/2 \/ 3 planner calls/)).toBeInTheDocument();
  switchTo("Recover interrupted run");
  await screen.findByRole("button", { name: "Resume" });
  expect(actions).toEqual(["cancel"]);
  expect(planner).not.toHaveBeenCalled();
  switchTo("Image");
  expect(prompt()).toHaveValue("My new image");
});

it("uses a plan only on explicit refinement and blocks a stale connection", async () => {
  session.plan = "a".repeat(43);
  const view = render(<GeneratePage />);
  type("An ocean scene");
  const picker = screen.getByRole("button", { name: /Prompt assistant: Assistant/ });
  fireEvent.keyDown(picker, { key: "Enter" });
  fireEvent.click(await screen.findByText("Plan model"));
  const refine = await screen.findByRole("button", { name: "Refine with ChatGPT" });
  fireEvent.click(refine);
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/prompt-refiner", expect.objectContaining({
    headers: expect.objectContaining({ "x-kavero-chatgpt": session.plan + "/plan-model" }),
  })));
  session.plan = "b".repeat(43);
  view.rerender(<GeneratePage />);
  expect(await screen.findByText("Reconnect ChatGPT")).toBeVisible();
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === "/api/prompt-refiner")).toHaveLength(1);
});

vi.mock("@/modules/storage/storage-actions", () => ({
  storageOptions: vi.fn(async () => ({ owner: "first", managed: false, drive: true, current: "google-drive",
    local: false, localGeneration: false, driveError: false, folder: null, email: null })),
  chooseStorage: vi.fn(),
}));
it("keeps the Generate draft open while reconnecting Drive in a separate tab", async () => {
  const normal = fetch;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/google-drive/preflight") return Response.json({ connected: false, canSave: false,
      reconnectRequired: true, warning: "Reconnect Drive.", usage: { used: 0 } });
    if (url === "/api/generation-submissions?dismissals=1") return Response.json([]);
    return normal(url, init);
  }));
  render(<GeneratePage />);
  type("Keep this mountain sketch");
  fireEvent.click(button("Generate"));
  const warning = await screen.findByRole("dialog", { name: "Drive save unavailable" });
  fireEvent.click(within(warning).getByRole("button", { name: "Reconnect first" }));
  const reconnect = await screen.findByRole("dialog", { name: "Reconnect Google Drive" });
  const link = within(reconnect).getByRole("link", { name: "Continue with Google" });
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(link).toHaveAttribute("href", "/api/google-drive/connect?next=%2Fsettings%2Fstorage");
  link.addEventListener("click", event => event.preventDefault(), { once: true });
  fireEvent.click(link);
  await waitFor(() => expect(screen.queryByText("Reconnect Google Drive")).toBeNull());
  expect(prompt()).toHaveValue("Keep this mountain sketch");
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContain("/api/generate");
});
