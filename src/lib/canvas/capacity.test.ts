import { describe, expect, it } from "vitest";
import { canvasJsonSchema, canvasPayloadError, pagePayloadSchema } from "./api";
import { CANVAS_JSON_MAX_BYTES, CANVAS_CAPACITY_MESSAGE } from "./limits";

describe("canvas capacity", () => {
  it("accepts exactly the UTF-8 byte limit and rejects one byte more", () => {
    const atLimit = JSON.stringify({ text: "x".repeat(CANVAS_JSON_MAX_BYTES - 11) });
    expect(new TextEncoder().encode(atLimit)).toHaveLength(CANVAS_JSON_MAX_BYTES);
    expect(canvasJsonSchema.safeParse(atLimit).success).toBe(true);
    expect(canvasJsonSchema.safeParse(atLimit + " ").success).toBe(false);
  });
  it("returns an actionable 413 for capacity errors and keeps malformed payloads at 400", async () => {
    const oversized = pagePayloadSchema.safeParse({ canvas_json: JSON.stringify({ text: "é".repeat(CANVAS_JSON_MAX_BYTES / 2) }) });
    if (oversized.success) throw Error("expected rejection");
    const reply = canvasPayloadError(oversized.error, "Invalid page payload.");
    expect(reply.status).toBe(413); expect(await reply.json()).toEqual({ error: CANVAS_CAPACITY_MESSAGE });
    const malformed = pagePayloadSchema.safeParse({ canvas_json: "{" });
    if (malformed.success) throw Error("expected rejection");
    expect(canvasPayloadError(malformed.error, "Invalid page payload.").status).toBe(400);
  });
});
