import { createParser } from "eventsource-parser";
import { account } from "./store";
import { current, noAccess, PlanError, resource } from "./connection";

export async function readPlanStream(body: ReadableStream<Uint8Array>) {
  let text = "", completed = false, total = 0;
  const parser = createParser({
    maxBufferSize: 1024 * 1024,
    onError() { throw noAccess(); },
    onEvent({ data }) {
      if (data === "[DONE]") return;
      const event = JSON.parse(data);
      if (event.type === "response.output_text.delta" && typeof event.delta === "string") text += event.delta;
      if (event.type === "response.completed") completed = event.response?.status === "completed";
      if (["error", "response.failed", "response.incomplete", "response.refusal.done"].includes(event.type)) throw noAccess();
      if (text.length > 64000) throw noAccess();
    },
  });
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    while (!completed) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 4 * 1024 * 1024) throw noAccess();
      parser.feed(decoder.decode(value, { stream: true }));
    }
  } finally { await reader.cancel().catch(() => undefined); }
  if (!completed || !text.trim()) throw new PlanError("ChatGPT stopped before the refinement was complete. Try again.");
  return text;
}

export async function refineWithPlan(owner: string, id: string, model: string, instructions: string,
  prompt: string, images: string[], schema: object, signal: AbortSignal) {
  const session = await current(owner, id);
  if (!session.models.some(item => item.slug === model)) throw new PlanError("Select an available ChatGPT model in Generate.");
  if (images.some(image => !/^data:image\/(png|jpeg|webp);base64,/i.test(image))) {
    throw new PlanError("ChatGPT references must be PNG, JPEG or WebP.");
  }
  if (images.reduce((sum, image) => sum + image.length, 0) > 40000000) throw new PlanError("Use smaller reference images for ChatGPT.");
  const cancelled = new AbortController();
  const check = async () => {
    const record = await account(owner).catch(() => null);
    if (record?.session?.id !== id) cancelled.abort();
  };
  const timer = setInterval(() => void check(), 1000);
  try {
    const response = await fetch(resource + "/responses", {
      method: "POST", cache: "no-store", redirect: "error",
      signal: AbortSignal.any([signal, cancelled.signal, AbortSignal.timeout(42000)]),
      headers: { Authorization: "Bearer " + session.access, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({
        model, instructions, store: false, stream: true,
        input: [{ role: "user", content: [
          { type: "input_text", text: prompt },
          ...images.map(image_url => ({ type: "input_image", image_url })),
        ] }],
        text: { format: { type: "json_schema", name: "kavero_prompt_refiner", strict: true, schema } },
      }),
    });
    if (response.status === 429) throw new PlanError("ChatGPT usage limit reached. Check your plan or try again later.");
    if (response.status === 401) throw new PlanError("Reconnect ChatGPT in Model Hub.");
    if (response.status === 400) throw new PlanError("This ChatGPT model could not process the request. Try a different model or remove references.");
    if (!response.ok || !response.body) throw noAccess();
    const result = await readPlanStream(response.body);
    await check();
    cancelled.signal.throwIfAborted();
    return result;
  } finally { clearInterval(timer); }
}
