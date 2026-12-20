// @vitest-environment node
import { expect, it } from "vitest";
import config from "../../../next.config";

it("applies the auth referrer policy after the global response headers", async () => {
  const rules = await config.headers!();
  const global = rules.findIndex(rule => rule.source === "/(.*)");
  const auth = rules.findIndex(rule => rule.source === "/auth/:path*");
  expect(global).toBeGreaterThanOrEqual(0);
  expect(auth).toBeGreaterThan(global);
  expect(rules[auth].headers).toContainEqual({ key: "Referrer-Policy", value: "no-referrer" });
});

it("retains the existing security headers for application pages", async () => {
  const rules = await config.headers!();
  const global = rules.find(rule => rule.source === "/(.*)")!;
  expect(global.headers).toEqual(expect.arrayContaining([
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
  ]));
});
