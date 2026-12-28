import { expect, it } from "vitest";
import { inspectRegistration, listRegistrations } from "./registry";

it("keeps incomplete and incompatible registrations inert, even when the owner claims support", () => {
  const entry = {
    name: "My experimental model",
    format: "custom.py",
    declares: ["text-to-image"],
    contextTokens: 8192,
  };
  const models = listRegistrations({ registeredModels: [{ name: "Unknown" }, entry] });
  expect(models).toHaveLength(2);
  expect(models[0]).toMatchObject({ runtime: "unknown", contextWindow: { source: "unknown" } });
  expect(models[1]).toMatchObject({
    runtime: "unsupported",
    contextWindow: { source: "user", value: 8192 },
    outputTokens: { source: "unknown" },
    declarations: ["text-to-image"],
    verified: [],
  });
  expect(() => inspectRegistration({ ...entry, verified: ["text-to-image"] })).toThrow();
});

it("labels publisher information separately from a pinned local recipe and its application limits", async () => {
  const { inspectLocalSource } = await import("./registry");
  const { localProfiles } = await import("./local/browser-profiles");
  const profile = localProfiles[0];
  const source = {
    source: "https://huggingface.co/Abiray/Qwen-Image-2.1-GGUF",
    id: "example",
    preferredFile: profile.file,
  };
  const snapshot = {
    source,
    declared: { task: "image-to-video" },
    recipeSupport: "known-recipe",
    recipeId: profile.recipeId,
    recipeManifest: profile.manifest,
    selectedFile: { name: profile.file },
    components: [{ role: "vae" }],
  };
  expect(inspectLocalSource(snapshot)).toMatchObject({
    publisherTask: "image-to-video",
    format: "gguf",
    dependencies: ["vae"],
    architecture: "Qwen Image 2.1",
    prompt: { source: "application-cap", utf16: 1000 },
    contextWindow: { source: "unknown" },
    verified: [],
  });
  expect(inspectLocalSource({ ...snapshot, recipeManifest: "changed" })).toMatchObject({
    architecture: null,
    prompt: { source: "unknown" },
    verified: [],
  });
});
