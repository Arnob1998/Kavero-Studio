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
