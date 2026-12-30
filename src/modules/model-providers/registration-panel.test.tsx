import { fireEvent, render, screen } from "@testing-library/react";
import { it, vi, expect } from "vitest";
import { RegistrationPanel } from "./registration-panel";
import { inspectRegistration } from "./registry";

it("shows declared capabilities without granting an unknown model access", async () => {
  const model = { name: "Lab model", declares: ["text-to-image"] };
  const send = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "PATCH") expect(JSON.parse(String(init.body))).toEqual({ registeredModels: [model] });
    return Response.json({
      registeredModels: init.method === "PATCH" ? [inspectRegistration(model)] : [],
      verification: { planner: false, renderer: false },
    });
  });
  vi.stubGlobal("fetch", send);
  try {
    render(<RegistrationPanel ownerId="owner" />);
    fireEvent.click(screen.getByRole("button", { name: "Model registry" }));
    fireEvent.change(await screen.findByLabelText(/Model name/), { target: { value: model.name } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Text to image" }));
    fireEvent.click(screen.getByRole("button", { name: "Register model" }));
    expect(await screen.findByText("Lab model")).toBeTruthy();
    expect(screen.getByText(/Declared by you.*text-to-image/)).toBeTruthy();
    expect(screen.getByText(/No verified operations/)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("separates requesting a quote from authorizing the selected paid check", async () => {
  const alias = "kavero-image-generation-default";
  const send = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "GET")
      return Response.json({
        registeredModels: [],
        verification: { planner: false, renderer: false },
        selected: {
          imageGenerationModelAlias: alias,
          chatOrchestrationModelAlias: "kavero-chat-orchestration-default",
        },
      });
    expect(init.headers).toMatchObject({ "X-Kavero-Owner": "owner", "X-Kavero-Check": "capability" });
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ alias, operation: "text-to-image", count: 2, types: ["image/png"] });
    return Response.json(
      body.confirmation === "one-use"
        ? { verified: true }
        : { confirmation: "one-use", estimateUSD: 0.12, count: 2 },
    );
  });
  vi.stubGlobal("fetch", send);
  try {
    render(<RegistrationPanel ownerId="owner" />);
    fireEvent.click(screen.getByRole("button", { name: "Model registry" }));
    fireEvent.change(await screen.findByLabelText("Output count"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Reference formats"), { target: { value: "png" } });
    fireEvent.click(screen.getByRole("button", { name: "Check availability and cost" }));
    const approve = await screen.findByRole("button", { name: "Confirm and run check" });
    expect(screen.getByText(/0\.12 USD/)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(2);
    fireEvent.click(approve);
    expect(await screen.findByText(/Verified for these settings/)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
  }
});
