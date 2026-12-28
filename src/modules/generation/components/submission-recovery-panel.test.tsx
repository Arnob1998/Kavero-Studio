import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SubmissionRecoveryPanel } from "./submission-recovery-panel";
import type { SubmissionStatus } from "../services/submission-status";
afterEach(cleanup);
const record = { ownerId: "owner", clientRunId: "key", kind: "generation" as const, createdAt: "2026-12-13" };
it("offers only a status check for an unconfirmed submission", () => {
  const check = vi.fn(); render(<SubmissionRecoveryPanel records={[record]} statuses={{}} busy={null} error={null} onCheck={check} onRecover={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Check status" })); expect(check).toHaveBeenCalledWith("key");
  expect(screen.queryByRole("button", { name: /retry|generate again/i })).not.toBeInTheDocument();
});
it("offers explicit saved-image recovery without suggesting recreation after deletion", () => {
  const status = { variants: [{ variant: 1, state: "received" }], outputs: [{ state: "deleted" }] } as SubmissionStatus;
  const props = { records: [record], statuses: { key: status }, busy: null, error: null, onCheck: vi.fn(), onRecover: vi.fn() };
  const view = render(<SubmissionRecoveryPanel {...props} />); expect(screen.getByText(/will not be recreated/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open saved images" })).not.toBeInTheDocument();
  view.rerender(<SubmissionRecoveryPanel {...props} statuses={{ key: { ...status, outputs: [{ ...status.outputs[0]!, state: "saved" }] } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Open saved images" })); expect(props.onRecover).toHaveBeenCalledWith("key");
});

it("counts only confirmed results and resurfaces changed outcomes after dismissal", async () => {
  const status = { ownerId: "owner", clientRunId: "key", submissionId: "batch", expectedCount: 4,
    variants: [{ variant: 1, state: "received", outputIds: ["a","b"] }, { variant: 2, state: "cancelled" }, { variant: 3, state: "unknown" }],
    outputs: [{ imageId: "1", outputId: "a", variant: 1, state: "saved" }], run: null } as SubmissionStatus;
  const props = { ownerId: "owner", records: [record], statuses: { key: status }, busy: null, error: null, onCheck: vi.fn(), onRecover: vi.fn() };
  const view = render(<SubmissionRecoveryPanel {...props} />);
  expect(screen.getByText(/1 saved.*1 cancelled.*3 unconfirmed/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss recovery notice" }));
  fireEvent.click(await screen.findByRole("button", { name: /Recovery history/ }));
  fireEvent.click(screen.getByRole("button", { name: "Check status" }));
  expect(props.onCheck).toHaveBeenCalledWith("key");
  view.rerender(<SubmissionRecoveryPanel {...props} statuses={{ key: { ...status, outputs: [{ ...status.outputs[0]!, state: "failed" }] } }} />);
  expect(screen.getByText(/1 failed/)).toBeInTheDocument();
  expect(screen.getByText("Check previous generation")).toBeInTheDocument();
});
