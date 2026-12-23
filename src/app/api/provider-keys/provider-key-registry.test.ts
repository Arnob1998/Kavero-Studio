import { describe, expect, it } from "vitest";
import {
  deserializeProviderCredentials,
  getBrowserProviderKeyCatalog,
  parseProviderCredentials,
  providerKeyRegistry,
  serializeProviderCredentials,
  supportedProviderIds,
} from "@/lib/provider-key-registry";

describe("provider key registry", () => {
  it("registers the MP-9B providers and deliberately excludes Ollama BYOK", () => {
    expect(supportedProviderIds).toEqual([
      "google-gemini",
      "openai",
      "groq",
      "azure-openai",
      "azure-openai-image",
      "openai-compatible",
    ]);
    expect(providerKeyRegistry).not.toHaveProperty("ollama");
  });

  it("describes single-key and multi-field providers", () => {
    expect(providerKeyRegistry["google-gemini"]).toMatchObject({ storageFormat: "raw-api-key", checkMode: "live" });
    expect(providerKeyRegistry["azure-openai"].credentialFields.map((field) => field.id)).toEqual([
      "apiKey",
      "apiBase",
      "apiVersion",
      "deploymentName",
      "baseModel",
    ]);
    expect(providerKeyRegistry["azure-openai"].checkMode).toBe("live");
    expect(providerKeyRegistry["azure-openai-image"]).toMatchObject({
      label: "Azure OpenAI (Image)",
      storageFormat: "json",
      checkMode: "live",
    });
    expect(providerKeyRegistry["openai-compatible"]).toMatchObject({
      storageFormat: "json",
      checkMode: "validation-only",
    });
  });

  it("projects a browser-safe provider catalog without storage or credential values", () => {
    const catalog = getBrowserProviderKeyCatalog();

    expect(catalog.map((provider) => provider.id)).toEqual(supportedProviderIds);
    expect(catalog.find((provider) => provider.id === "openai-compatible")).toMatchObject({
      checkMode: "validation-only",
      credentialFields: [
        { id: "apiKey", required: false, secret: true, inputType: "password" },
        { id: "apiBase", required: true, secret: false, inputType: "url" },
      ],
    });
    expect(JSON.stringify(catalog)).not.toContain("storageFormat");
    expect(JSON.stringify(catalog)).not.toContain("apiBase\":\"https://");
    expect(catalog.find((provider) => provider.id === "azure-openai")).toMatchObject({
      logoPath: "/llm-providers/Microsoft_Azure.svg",
      checkMode: "live",
      credentialFields: expect.arrayContaining([
        expect.objectContaining({ id: "deploymentName" }),
        expect.objectContaining({ id: "baseModel", inputType: "select" }),
      ]),
    });
    expect(catalog.find((provider) => provider.id === "azure-openai")?.credentialFields
      .find((field) => field.id === "baseModel")?.options).toEqual(expect.arrayContaining([
        { value: "gpt-5.6-sol", label: "GPT-5.6 Sol" },
        { value: "gpt-5.6-terra", label: "GPT-5.6 Terra" },
        { value: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
      ]));
    expect(catalog.find((provider) => provider.id === "azure-openai-image")?.credentialFields
      .find((field) => field.id === "baseModel")?.options).toEqual([
        { value: "gpt-image-2", label: "GPT Image 2" },
        { value: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare" },
        { value: "gpt-image-2.5-sunburst", label: "GPT Image 2.5 Sunburst" },
      ]);
  });

  it("round-trips legacy Gemini strings and JSON multi-field credentials", () => {
    const gemini = { apiKey: "AIzaSy0123456789012345678901234" };
    expect(serializeProviderCredentials("google-gemini", gemini)).toBe(gemini.apiKey);
    expect(deserializeProviderCredentials("google-gemini", gemini.apiKey)).toEqual(gemini);

    const azure = {
      apiKey: "azure-key-012345678901234567890",
      apiBase: "https://kavero.openai.azure.com",
      apiVersion: "2025-04-01-preview",
      deploymentName: "deployment-one",
      baseModel: "gpt-4.1" as const,
    };
    expect(deserializeProviderCredentials("azure-openai", serializeProviderCredentials("azure-openai", azure))).toEqual(azure);
    const azureImage = {
      apiKey: azure.apiKey,
      apiBase: azure.apiBase,
      apiVersion: "2024-02-01" as const,
      deploymentName: "image-deployment",
      baseModel: "gpt-image-2" as const,
    };
    expect(deserializeProviderCredentials("azure-openai-image", serializeProviderCredentials("azure-openai-image", azureImage))).toEqual(azureImage);
  });

  it("accepts only the validated Azure image deployment mapping", () => {
    const valid = {
      apiKey: "azure-image-key-012345678901234567890",
      apiBase: "https://kavero.openai.azure.com",
      apiVersion: "2024-02-01",
      deploymentName: "image-deployment",
      baseModel: "gpt-image-2",
    };
    expect(parseProviderCredentials("azure-openai-image", valid)).toEqual(valid);
    expect(parseProviderCredentials("azure-openai-image", { ...valid, baseModel: "gpt-image-2.5-flare" })).toBeNull();
    const flare = { ...valid, baseModel: "gpt-image-2.5-flare", apiVersion: "2025-04-01-preview" };
    expect(parseProviderCredentials("azure-openai-image", flare)).toEqual(flare);
    expect(parseProviderCredentials("azure-openai-image", { ...valid, baseModel: "gpt-image-1" })).toBeNull();
    expect(parseProviderCredentials("azure-openai-image", { ...valid, deploymentName: "bad/name" })).toBeNull();
  });

  it.each([
    "http://models.example.com/v1",
    "https://localhost:11434/v1",
    "https://127.0.0.1/v1",
    "https://10.0.0.2/v1",
    "https://169.254.169.254/latest",
    "https://user:password@example.com/v1",
  ])("rejects unsafe OpenAI-compatible base URL %s", (apiBase) => {
    expect(parseProviderCredentials("openai-compatible", { apiBase })).toBeNull();
  });

  it("rejects incomplete, arbitrary-route, and unsafe Azure credentials", () => {
    const valid = {
      apiKey: "azure-key-012345678901234567890",
      apiBase: "https://kavero.openai.azure.com",
      apiVersion: "2025-04-01-preview",
      deploymentName: "deployment-one",
      baseModel: "gpt-4o",
    };
    expect(parseProviderCredentials("azure-openai", valid)).toEqual(valid);
    expect(parseProviderCredentials("azure-openai", {
      ...valid,
      apiBase: "https://kavero-resource.cognitiveservices.azure.com",
    })).toEqual({
      ...valid,
      apiBase: "https://kavero-resource.cognitiveservices.azure.com",
    });
    expect(parseProviderCredentials("azure-openai", { ...valid, baseModel: "gpt-5.6-sol" })).toEqual({
      ...valid,
      baseModel: "gpt-5.6-sol",
    });
    expect(parseProviderCredentials("azure-openai", { ...valid, deploymentName: "bad/name" })).toBeNull();
    expect(parseProviderCredentials("azure-openai", { ...valid, baseModel: "azure/arbitrary" })).toBeNull();
    expect(parseProviderCredentials("azure-openai", { ...valid, apiBase: "https://example.com" })).toBeNull();
    expect(parseProviderCredentials("azure-openai", { ...valid, baseModel: undefined })).toBeNull();
  });
});
