import { expect, it } from "vitest";
import { authFeedback, authFailure, legacyAuthDestination } from "./feedback";
it("moves legacy confirmation codes to the callback with a safe destination", () => {
  expect(legacyAuthDestination(new URLSearchParams("code=synthetic&next=//outside.example"))).toBe("/auth/callback?code=synthetic&flow=signup&next=%2Fdashboard");
  expect(legacyAuthDestination(new URLSearchParams("tab=apps"))).toBeNull();
});
it("recognizes legacy fragment errors and never forwards error descriptions", () => {
  const result = legacyAuthDestination(new URLSearchParams("error_code=otp_expired&error_description=private-token&next=/gallery"));
  expect(result).toContain("reason=expired"); expect(result).not.toContain("private-token");
  expect(authFailure("bad_code_verifier")).toBe("browser");
});
it("uses actionable safe messages for rates, passwords and unexpected failures", () => {
  expect(authFeedback({ code: "invalid_credentials", message: "private-token" }, "sign-in")).toContain("incorrect");
  expect(authFeedback({ status: 429 }, "email")).toContain("wait");
  expect(authFeedback({ code: "weak_password" }, "update")).toContain("stronger");
  expect(authFeedback({ message: "private-token" }, "email")).not.toContain("private-token");
});
it("preserves email token type on legacy root returns and leaves verification to the callback", () => {
  expect(legacyAuthDestination(new URLSearchParams("token_hash=synthetic&type=recovery&next=//outside.example"))).toBe("/auth/callback?token_hash=synthetic&type=recovery&next=%2Fdashboard");
});
