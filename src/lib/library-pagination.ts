import { z } from "zod";

const cursorSchema = z.object({
  version: z.literal(1),
  kind: z.enum(["designs", "assets", "prompts"]),
  id: z.string().uuid(),
  time: z.string().datetime({ offset: true }),
  sort: z.number().int().min(0).max(2147483647).optional(),
  search: z.string().max(200).default(""),
});
export type LibraryCursor = z.infer<typeof cursorSchema>;
export function parseLibraryPage(request: Request | undefined, kind: LibraryCursor["kind"]) {
  const params = new URL(request?.url ?? "http://localhost/").searchParams;
  const limit = z.coerce.number().int().min(1).max(100).parse(params.get("limit") ?? 24);
  const search = z.string().trim().max(200).parse(params.get("q") ?? "");
  const raw = params.get("cursor");
  let cursor: LibraryCursor | null = null;
  if (raw) {
    if (raw.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error("Invalid cursor");
    cursor = cursorSchema.parse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
    if (cursor.kind !== kind || cursor.search !== search || (kind === "prompts" && cursor.sort === undefined)) {
      throw new Error("Cursor does not match this list");
    }
  }
  return { limit, search, cursor, includeUsage: params.get("usage") !== "0" };
}
export function encodeLibraryCursor(cursor: LibraryCursor) {
  return Buffer.from(JSON.stringify(cursorSchema.parse(cursor))).toString("base64url");
}
export function libraryPage<T extends { id: string; created_at: string; updated_at?: string; sort_order?: number }>(
  rows: T[], limit: number, kind: LibraryCursor["kind"], search = "",
) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const nextCursor = rows.length > limit && last ? encodeLibraryCursor({
    version: 1, kind, id: last.id, time: kind === "designs" ? last.updated_at! : last.created_at,
    ...(kind === "prompts" ? { sort: last.sort_order! } : {}), search,
  }) : null;
  return { items, nextCursor };
}
export function timeCursorFilter(column: "updated_at" | "created_at", cursor: LibraryCursor) {
  return `${column}.lt.${cursor.time},and(${column}.eq.${cursor.time},id.lt.${cursor.id})`;
}
export function promptCursorFilter(cursor: LibraryCursor) {
  return `sort_order.gt.${cursor.sort},and(sort_order.eq.${cursor.sort},created_at.lt.${cursor.time}),and(sort_order.eq.${cursor.sort},created_at.eq.${cursor.time},id.lt.${cursor.id})`;
}
