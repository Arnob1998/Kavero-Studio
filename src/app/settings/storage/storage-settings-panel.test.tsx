vi.mock("@/modules/storage/storage-actions", () => ({
  storageOptions: vi.fn(async () => ({ drive: true, managed: false, current: "google-drive" })),
  chooseStorage: vi.fn(),
}));
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { StorageSettingsPanel } from "./storage-settings-panel";
const assign = vi.fn();
const empty = { connected: false, reconnectRequired: false, usage: { used: 0 }, connection: null };
const connected = { connected: true, reconnectRequired: false, usage: { used: 3 }, connection: { googleEmail: "you@example.com", folderId: "folder", folderName: "Kavero images", folderStatus: "available" } };
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(empty))); Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign } }); });
afterEach(() => { vi.unstubAllGlobals(); });
it("offers a provider card with a generic connect action and safely starts authorization", async () => {
  const user = userEvent.setup();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(empty)).mockResolvedValueOnce(Response.json({ authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic" }));
  render(<StorageSettingsPanel next="/canvas" />);
  expect(await screen.findByRole("radio", { name: "Google Drive" })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "Connect storage" })).toBeEnabled());
  await user.click(screen.getByRole("button", { name: "Connect storage" }));
  expect(assign).not.toHaveBeenCalled();
  await user.click(await screen.findByRole("button", { name: "Continue with Google" }));
  expect(fetch).toHaveBeenLastCalledWith("/api/google-drive/connect?next=%2Fcanvas", expect.objectContaining({ method: "POST" }));
  expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=synthetic");
  expect(screen.getByRole("button", { name: "Connecting…" })).toBeDisabled();
  fireEvent(window, new Event("pageshow")); expect(screen.getByRole("button", { name: "Continue with Google" })).toBeEnabled();
});
it("shows retry for a failed status check instead of claiming storage is disconnected", async () => {
  const user = userEvent.setup(); vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 503 })).mockResolvedValueOnce(Response.json(connected));
  render(<StorageSettingsPanel />);
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t check your storage");
  expect(screen.queryByText("Not connected")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry connection check" }));
  expect(await screen.findByText("you@example.com")).toBeInTheDocument(); expect(screen.getByText("Connected", { exact: true })).toBeInTheDocument();
});
it.each(["reconnect", "missing"])("shows the %s attention state instead of a connected badge", async state => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...connected, connected: state !== "reconnect", reconnectRequired: state === "reconnect", connection: { ...connected.connection, folderStatus: state === "missing" ? "missing" : "available" } }));
  render(<StorageSettingsPanel />);
  expect(await screen.findByRole("button", { name: "Reconnect storage" })).toBeInTheDocument();
  expect(screen.queryByText("Connected", { exact: true })).not.toBeInTheDocument();
});
it("redirects a connection failure to a branded result instead of an API JSON page", async () => {
  const user = userEvent.setup(); vi.mocked(fetch).mockResolvedValueOnce(Response.json(empty)).mockResolvedValueOnce(Response.json({}, { status: 403 }));
  render(<StorageSettingsPanel next="//outside.invalid" />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Connect storage" })).toBeEnabled());
  await user.click(screen.getByRole("button", { name: "Connect storage" }));
  expect(assign).not.toHaveBeenCalled();
  await user.click(await screen.findByRole("button", { name: "Continue with Google" }));
  expect(assign).toHaveBeenCalledWith("/settings/storage/connection-result?status=error&next=%2Fdashboard");
});
it("rejects an unexpected authorization host", async () => {
  const user = userEvent.setup(); vi.mocked(fetch).mockResolvedValueOnce(Response.json(empty)).mockResolvedValueOnce(Response.json({ authorizationUrl: "https://outside.invalid/" }));
  render(<StorageSettingsPanel />); await waitFor(() => expect(screen.getByRole("button", { name: "Connect storage" })).toBeEnabled());
  await user.click(screen.getByRole("button", { name: "Connect storage" }));
  expect(assign).not.toHaveBeenCalled();
  await user.click(await screen.findByRole("button", { name: "Continue with Google" }));
  expect(assign).toHaveBeenCalledWith("/settings/storage/connection-result?status=error&next=%2Fsettings%2Fstorage");
});
it("asks before disconnecting, handles a lost response, and offers a fresh status check", async () => {
  const user = userEvent.setup(); vi.mocked(fetch).mockResolvedValueOnce(Response.json(connected)).mockRejectedValueOnce(Error("synthetic network failure")).mockResolvedValueOnce(Response.json(empty));
  render(<StorageSettingsPanel />); await user.click(await screen.findByRole("button", { name: "Disconnect" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Your files will remain in Google Drive");
  await user.click(screen.getAllByRole("button", { name: "Disconnect" }).find(button => button.closest('[role="alertdialog"]'))!);
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm the disconnect");
  await user.click(screen.getByRole("button", { name: "Check connection" }));
  expect(await screen.findByText("Not connected", { exact: true })).toBeInTheDocument();
});
it("shows managed workspace storage without accessing Drive routes", () => {
  render(<StorageSettingsPanel deploymentProfile="local-first" />);
  expect(fetch).not.toHaveBeenCalled(); expect(screen.getByRole("radio", { name: "Kavero Storage" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Connect storage" })).not.toBeInTheDocument();
});

it("keeps local storage selected until the owner confirms and never starts OAuth on cancel", async () => {
  const user = userEvent.setup();
  const actions = await import("@/modules/storage/storage-actions");
  vi.mocked(actions.storageOptions).mockResolvedValueOnce({
    current: "kavero-managed", managed: true, drive: true, driveError: false, local: true,
    localGeneration: false, folder: null, email: null, owner: "owner",
  });
  render(<StorageSettingsPanel managed chooser local />);
  await user.click(screen.getByRole("button", { name: "Switch storage" }));
  expect(await screen.findByRole("radio", { name: /Local storage/ })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: /Google Drive/ }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(actions.chooseStorage).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("reconnects a missing folder and rejects a return path back into the connection result", async () => {
  const user = userEvent.setup();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    ...connected, connection: { ...connected.connection, folderStatus: "missing" },
  })).mockResolvedValueOnce(Response.json({}, { status: 401 }));
  render(<StorageSettingsPanel next="/settings/storage/connection-result?status=error" />);
  await user.click(await screen.findByRole("button", { name: "Reconnect storage" }));
  expect(await screen.findByText("Reconnect Google Drive")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Continue with Google" }));
  expect(fetch).toHaveBeenLastCalledWith("/api/google-drive/connect?next=%2Fsettings%2Fstorage",
    expect.objectContaining({ method: "POST" }));
  expect(assign).toHaveBeenCalledWith("/settings/storage/connection-result?status=sign-in&next=%2Fsettings%2Fstorage");
});
