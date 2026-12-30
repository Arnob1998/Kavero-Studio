import { afterEach, expect, it } from "vitest";
import { hideNotice, loadNotices } from "./recovery-notices";

afterEach(() => localStorage.clear());
it("keeps dismissal in this installation and account only", async () => {
  const row = { ownerId: "one", clientRunId: "key", kind: "edit" as const, createdAt: "2026-12-27", revision: "unchecked" };
  await hideNotice(row);
  expect(await loadNotices("one")).toEqual([row]);
  expect(await loadNotices("two")).toEqual([]);
  localStorage.clear();
  expect(await loadNotices("one")).toEqual([]);
});
