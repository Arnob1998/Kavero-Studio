import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ChatGPTPanel } from "./connection-panel";

afterEach(() => { cleanup(); history.replaceState({}, "", "/"); });

it("distinguishes eligible prompt usage from separate image billing", () => {
  render(<ChatGPTPanel plan={{ returning: true }} />);
  const button = screen.getByRole("button", { name: "Continue with ChatGPT" });
  expect(button.closest("form")).toHaveAttribute("method", "post");
  expect(button.closest("form")).toHaveAttribute("action", "/api/chatgpt/start");
  expect(screen.getByText(/billed separately/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Use another account" })).toHaveAttribute("formaction", "/api/chatgpt/different");
});

it("identifies the connected account, offers refresh and confirms disconnect", () => {
  render(<ChatGPTPanel plan={{ id: "connection", email: "example@example.org", models: [] }} />);
  expect(screen.getByText("example@example.org")).toBeVisible();
  expect(screen.getByRole("button", { name: "Refresh models" })).toHaveAttribute("formaction", "/api/chatgpt/refresh");
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(screen.getByRole("button", { name: "Confirm disconnect" })).toHaveAttribute("value", "connection");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("button", { name: "Confirm disconnect" })).toBeNull();
});

it("warns if revocation is unconfirmed and clears the result parameter", () => {
  history.replaceState({}, "", "/settings/models?source=cloud&chatgpt=unconfirmed");
  render(<ChatGPTPanel plan={{ returning: true }} />);
  expect(screen.getByRole("status")).toHaveTextContent("Remove access in ChatGPT settings");
  expect(location.search).toBe("?source=cloud");
});
