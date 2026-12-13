import { describe, expect, it } from "vitest";
import { encodeLibraryCursor, libraryPage, parseLibraryPage, promptCursorFilter, timeCursorFilter } from "./library-pagination";
import { appendUniqueItems } from "@/modules/shared/list-items";
import { toDesignSummary } from "@/modules/canvas/utils/design-summary";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const time = "2026-12-12T00:00:00.123456+00:00";
const url = (cursor: string, extra = "") => new Request("http://localhost/?cursor=" + cursor + extra);
describe("bounded library pages", () => {
  it("continues tied timestamps using the final emitted UUID", () => {
    const rows = [6, 5, 4, 3, 2, 1].map((n) => ({ id: id(n), created_at: time, updated_at: time }));
    const seen: string[] = [];
    let remaining = rows;
    do {
      const page = libraryPage(remaining.slice(0, 3), 2, "assets");
      seen.push(...page.items.map((item) => item.id));
      if (!page.nextCursor) break;
      const cursor = parseLibraryPage(url(page.nextCursor), "assets").cursor!;
      expect(cursor.time).toBe(time);
      expect(timeCursorFilter("created_at", cursor)).toContain(`id.lt.${page.items.at(-1)!.id}`);
      remaining = remaining.filter((row) => row.id < cursor.id);
    } while (remaining.length);
    expect(seen).toEqual(rows.map((row) => row.id));
    expect(new Set(seen).size).toBe(rows.length);
  });
  it("keeps prompt sort order and search in the cursor", () => {
    const token = encodeLibraryCursor({ version: 1, kind: "prompts", id: id(2), time, sort: 7, search: 'quote "%,(test)' });
    const cursor = parseLibraryPage(url(token, "&q=" + encodeURIComponent('quote "%,(test)')), "prompts").cursor!;
    expect(promptCursorFilter(cursor)).toBe(`sort_order.gt.7,and(sort_order.eq.7,created_at.lt.${time}),and(sort_order.eq.7,created_at.eq.${time},id.lt.${id(2)})`);
    expect(() => parseLibraryPage(url(token), "prompts")).toThrow();
    expect(() => parseLibraryPage(url(token), "assets")).toThrow();
  });
  it("rejects malformed filters and keeps request size separate from item quotas", () => {
    for (const query of ["?limit=0", "?limit=101", "?limit=1.5", "?cursor=bad", "?cursor=()"]) {
      expect(() => parseLibraryPage(new Request("http://localhost/" + query), "assets")).toThrow();
    }
    expect(parseLibraryPage(undefined, "assets").limit).toBe(24);
    expect(parseLibraryPage(new Request("http://localhost/?limit=100"), "assets").limit).toBe(100);
  });
  it("does not create a cursor or hide the last item on an exact-sized final page", () => {
    const rows = [1, 2].map((n) => ({ id: id(n), created_at: time }));
    expect(libraryPage(rows, 2, "assets")).toEqual({ items: rows, nextCursor: null });
  });
  it("appends new IDs without replacing newer local metadata", () => {
    const existing = { id: id(1), referencesLoaded: true, name: "new" };
    expect(appendUniqueItems([existing], [{ ...existing, referencesLoaded: false, name: "old" }, { id: id(2), name: "second", referencesLoaded: false }]))
      .toEqual([existing, { id: id(2), name: "second", referencesLoaded: false }]);
  });
  it("strips canvas and custom metadata from summaries", () => {
    const full = { id: id(1), name: "Poster", width: 1080, height: 1080, thumbnail_url: null,
      created_at: time, updated_at: time, canvas_json: "x".repeat(100000), metadata: { large: "x".repeat(100000) } };
    const summary = toDesignSummary(full);
    expect(summary).not.toHaveProperty("canvas_json");
    expect(summary).not.toHaveProperty("metadata");
    expect(JSON.stringify(summary).length).toBeLessThan(300);
  });
  it("keeps the first list response small for the same sixty-design fixture", () => {
    const canvasJson = JSON.stringify({ objects: Array.from({ length: 1000 }, (_, n) => ({
      type: "rect", left: n, top: n, width: 100, height: 100, fill: "blue", name: "Element " + n,
    })) });
    const full = Array.from({ length: 60 }, (_, n) => ({
      id: id(60-n), name: "Poster " + n, width: 1080, height: 1080, thumbnail_url: null,
      created_at: time, updated_at: time, canvas_json: canvasJson, metadata: { folder: "examples" },
    }));
    const page = libraryPage(full.slice(0,25).map(toDesignSummary),24,"designs");
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
    const before = bytes(full), after = bytes({ designs: page.items, nextCursor: page.nextCursor });
    expect(page.items).toHaveLength(24);
    expect(page.nextCursor).not.toBeNull();
    expect(after).toBeLessThan(10000);
    process.stdout.write(JSON.stringify({ fixture: "sixty designs with 1000 objects each", beforeRecords: 60, afterRecords: 24, beforeResponseBytes: before, afterResponseBytes: after }) + "\n");
  });
});
