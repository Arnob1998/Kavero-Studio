import { expect, it } from "vitest";
import { createGenerationLimiter } from "./generation-rate";

it("limits each account separately, bounds memory and expires windows", () => {
  const check = createGenerationLimiter(2);
  expect(check("a", "1", 0)).toBeNull();
  expect(check("b", "1", 100)).toBeNull();
  expect(check("c", "1", 200)?.status).toBe(429);
  expect(check("a", "1", 1001)?.headers.get("Retry-After")).toBe("59");
  expect(check("c", "1", 60000)).toBeNull();
  expect(check("b", "1", 60000)?.status).toBe(429);
});

it("defaults off and rejects invalid configuration", () => {
  const check = createGenerationLimiter();
  expect(check("a", undefined)).toBeNull();
  expect(check("a", "0")?.status).toBe(503);
  expect(check("a", "1.5")?.status).toBe(503);
});
