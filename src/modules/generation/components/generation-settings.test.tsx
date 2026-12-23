import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getBrowserImageModels } from "@/modules/model-providers/image-browser";
import { GenerationSettings } from "./generation-settings";

const models = getBrowserImageModels("standalone-generate");
const model = models.find(item => item.featureAspectRatios["standalone-generate"].includes("9:16"))!;
const settings = { model: model.legacyModelId, count: "2", thinking: "balanced", aspect: "auto",
  quality: "1K", providerQuality: "auto", background: "auto" };

afterEach(cleanup);

it("applies a ratio once, closes the panel and leaves the prompt alone", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const submit = vi.fn();
  render(<form onSubmit={submit}><GenerationSettings model={model} settings={settings} onSelect={onSelect} /></form>);
  const ratio = screen.getByRole("button", { name: "Aspect ratio" });
  await user.click(ratio);
  const panel = await screen.findByRole("region", { name: "Aspect ratio" });
  expect(ratio.closest("form")).toContainElement(panel);
  expect(ratio).toHaveAttribute("aria-expanded", "true");
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(within(panel).getByRole("button", { name: /9:16/ }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("aspect", "9:16");
  expect(screen.queryByRole("region")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it("switches directly, dismisses on Escape and outside click, and preserves the outside action", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const outside = vi.fn();
  render(<><GenerationSettings model={model} settings={settings} onSelect={onSelect} />
    <button onClick={outside}>Outside</button></>);
  const count = screen.getByRole("button", { name: "Images per run" });
  const ratio = screen.getByRole("button", { name: "Aspect ratio" });
  await user.click(count);
  await user.click(ratio);
  expect(await screen.findByRole("region", { name: "Aspect ratio" })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(ratio).toHaveFocus();
  expect(screen.queryByRole("region")).toBeNull();
  await user.click(count);
  await user.click(screen.getByRole("button", { name: "Outside" }));
  expect(outside).toHaveBeenCalledOnce();
  expect(screen.queryByRole("region")).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it("hides settings the model cannot change", () => {
  render(<GenerationSettings model={{ ...model, fixedResolutionWarning: "Fixed size",
    reasoning: { values: [], default: null }, background: { values: ["auto"], default: "auto" } }}
    settings={settings} onSelect={vi.fn()} />);
  for (const name of ["Image reasoning", "Output size", "Image background"]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }
});
