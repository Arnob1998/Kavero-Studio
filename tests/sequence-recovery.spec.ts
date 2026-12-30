import { expect, test } from "@playwright/test";
import { signInForGeneration } from "./save-retry";

test.skip(process.env.KAVERO_E2E_FIXTURE !== "1" || !process.env.KAVERO_E2E_SEQUENCE, "Requires the isolated Sequence drill");
test.setTimeout(120_000);

test("recovers a cancelled frame once and resumes at the next frame", async ({ page, baseURL }) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await signInForGeneration(page);
  const input = JSON.parse(process.env.KAVERO_E2E_SEQUENCE!);
  const runs = "/api/sequence/runs";
  const headers = { "X-Kavero-Owner": input.owner };
  const created = await page.request.post(runs, { headers, data: input.approval });
  expect(created.status(), "freeze approved plan").toBe(201);
  let { sequence } = await created.json();
  const sequenceId = sequence.id;
  const attemptId = crypto.randomUUID();
  async function checkpoint(action: string, fields = {}, expected = 200) {
    const response = await page.request.put(runs, {
      headers, data: { action, sequenceId, expectedVersion: sequence.version, ...fields },
    });
    expect(response.status(), action).toBe(expected);
    if (expected === 200) sequence = (await response.json()).sequence;
  }
  async function reload() {
    const response = await page.request.get(runs + "?id=" + sequenceId, { headers });
    expect(response.status()).toBe(200);
    sequence = (await response.json()).sequence;
  }
  await checkpoint("start");
  await checkpoint("attempt-start", { frameId: "frame-1", attemptId, render: input.render });
  const generated = await page.request.post("/api/generate", {
    headers: { ...headers, "x-kavero-generation-owner": input.owner },
    data: {
      ...input.render, prompt: input.approval.plan.frames[0].prompt, modelAlias: input.approval.imageModelAlias,
      clientRunId: attemptId, sequenceContext: {
        sequenceId, planRevisionId: sequence.execution.activePlanRevisionId, frameId: "frame-1",
        framePosition: 1, attemptId, referenceIds: [], sourceOutputIds: [],
      },
    },
  });
  expect(generated.status(), "generate first frame").toBe(200);
  const saved = (await generated.json()).saveRecovery.outputs[0];
  expect(saved.state).toBe("saved");
  expect(saved.imageId).toBeTruthy();
  // The image was saved but the editor lost the acknowledgement before checkpointing.
  await checkpoint("cancel");
  await checkpoint("attempt-failure", { attemptId, errorCode: "network_error", retryable: true });
  await page.reload();
  await reload();
  await checkpoint("resume", {}, 409);
  await checkpoint("recover");
  expect(sequence.execution.status).toBe("cancelled");
  await checkpoint("recover", {}, 409);
  await checkpoint("resume");
  await reload();
  expect(sequence.execution).toMatchObject({ status: "running", nextFrameId: "frame-2", imageCallsUsed: 1 });
  expect(sequence.outputs, "Reload must retain the original saved frame").toMatchObject([{ generatedImageId: saved.imageId, attemptId }]);
  expect(sequence.attempts).toMatchObject([{ id: attemptId, status: "succeeded" }]);
});
