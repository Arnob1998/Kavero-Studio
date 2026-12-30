import { expect, test } from "@playwright/test";
import { signIn } from "./save-retry";

test("requires new renderer evidence after a deployment change", async ({ page, baseURL }) => {
  test.skip(process.env.KAVERO_E2E_FIXTURE !== "1" || !process.env.KAVERO_E2E_DEPLOYMENT, "Disposable gateway only");
  test.setTimeout(120_000);
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const { stage, request } = JSON.parse(process.env.KAVERO_E2E_DEPLOYMENT!);
  // Land on the owner endpoint so closing this API drill cannot interrupt workspace loading.
  await signIn(page, "/api/generation-saves");
  const identity = await page.request.get("/api/generation-saves");
  expect(identity.status()).toBe(200);
  const { ownerId } = await identity.json();
  expect(ownerId).toBeTruthy();
  const generate = (data: Record<string, unknown>) => page.request.post("/api/generate", {
    headers: { "x-kavero-generation-owner": ownerId }, data,
  });

  const response = await generate(request);
  if (stage === "stale") {
    expect(response.status(), "Changed deployment must reject the old receipt").toBe(409);
    expect(await response.json()).toMatchObject({ code: "verification-required" });
    return;
  }

  expect(stage).toBe("fresh");
  expect(response.status(), "Fresh evidence must restore the original request").toBe(200);
  expect((await response.json()).saveRecovery.outputs).toMatchObject([{ state: "saved" }]);
  const different = await generate({ ...request, clientRunId: crypto.randomUUID(), aspectRatio: "1:1" });
  expect(different.status(), "Fresh evidence must stay scoped to the verified settings").toBe(409);
  expect(await different.json()).toMatchObject({ code: "verification-required" });
});
