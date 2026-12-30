"use client";

import { VerificationControls } from "./verification-controls";
import type { ModelProviderPreferenceSelection } from "./preferences";
import { useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Input } from "@/components/base/input/input";
import type { inspectRegistration } from "./registry";

type Entry = ReturnType<typeof inspectRegistration>;
type Settings = {
  selected: ModelProviderPreferenceSelection;
  registeredModels: Entry[];
  verification: { planner: boolean; renderer: boolean };
};
const operations = [
  ["text-to-image", "Text to image"],
  ["reference-edit", "Reference editing"],
  ["plan", "Sequence planning"],
  ["image-input", "Image input"],
] as const;
const facts = [
  ["version", "Version"],
  ["type", "Model type"],
  ["architecture", "Architecture"],
  ["format", "File format"],
  ["hardware", "Hardware requirements"],
  ["dependencies", "Dependencies, comma separated"],
  ["contextTokens", "Context window in tokens"],
  ["outputTokens", "Maximum output tokens"],
] as const;

export function RegistrationPanel({ ownerId }: { ownerId: string }) {
  const [settings, setSettings] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function request(models?: Entry["model"][]) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/model-providers", {
        method: models ? "PATCH" : "GET",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Kavero-Owner": ownerId },
        body: models ? JSON.stringify({ registeredModels: models }) : undefined,
      });
      if (!response.ok) throw Error();
      setSettings(await response.json());
      return true;
    } catch {
      setError(
        "Could not update the registry. Check for duplicate names, invalid limits or an account change.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col items-start gap-4 py-4">
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        aria-expanded={!!settings}
        onClick={() => (settings ? setSettings(undefined) : void request())}
      >
        Model registry
      </Button>
      {error && (
        <p role="alert" className="text-body-regular text-text-error-primary">
          {error}
        </p>
      )}
      {settings && (
        <div className="flex w-full flex-col gap-4 rounded-3xl border border-border-button-default p-6 text-body-regular text-text-secondary">
          {settings.selected && <VerificationControls ownerId={ownerId} selected={settings.selected} />}
          <h3 className="text-headline-medium text-text-primary">Your registrations</h3>
          <p>
            Register a model by name. Optional details are your declarations. Registration runs no code and
            never enables generation.
          </p>
          {settings.registeredModels.map(({ model, declarations, runtime, catalogHints }) => (
            <div
              key={model.name}
              className="flex flex-col items-start gap-2 border-t border-separator-border pt-4"
            >
              <bdi className="text-body-medium text-text-primary">{model.name}</bdi>
              <p>Declared by you · {declarations.join(", ") || "No capabilities"}</p>
              {facts.map(
                ([key, label]) =>
                  model[key] && (
                    <p key={key}>
                      {label} · <bdi>{String(model[key])}</bdi>
                    </p>
                  ),
              )}
              {catalogHints && (
                <p>
                  Catalog hints ·{" "}
                  {[
                    catalogHints.textToImage && "text to image",
                    catalogHints.referenceEdit && "reference editing",
                    catalogHints.imageInput && "image input",
                    catalogHints.planner?.eligible && "planning",
                  ]
                    .filter(Boolean)
                    .join(", ") || "None"}
                </p>
              )}
              <p>Runtime {runtime} · No verified operations</p>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void request(
                    settings.registeredModels
                      .filter((row) => row.model.name !== model.name)
                      .map((row) => row.model),
                  )
                }
              >
                Remove registration
              </Button>
            </div>
          ))}
          <form
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const fields = new FormData(form);
              const model: Entry["model"] = {
                name: String(fields.get("name")).trim(),
                declares: operations.filter(([key]) => fields.has(key)).map(([key]) => key),
              };
              for (const [key] of facts) {
                const value = String(fields.get(key) ?? "").trim();
                if (!value) continue;
                if (key === "contextTokens" || key === "outputTokens") model[key] = Number(value);
                else if (key === "dependencies")
                  model.dependencies = value.split(",").map((item) => item.trim());
                else model[key] = value;
              }
              if (await request([...settings.registeredModels.map((row) => row.model), model])) form.reset();
            }}
          >
            <Input name="name" label="Model name" isRequired maxLength={200} />
            <div className="grid gap-4 md:grid-cols-2">
              {facts.map(([key, label]) => (
                <Input key={key} name={key} label={label} maxLength={200} />
              ))}
              {operations.map(([key, label]) => (
                <Checkbox key={key} name={key}>
                  {label}
                </Checkbox>
              ))}
            </div>
            <Button type="submit" disabled={busy || settings.registeredModels.length >= 50}>
              Register model
            </Button>
          </form>
        </div>
      )}
    </section>
  );
}
