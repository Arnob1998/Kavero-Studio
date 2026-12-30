"use client";

import { useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Radio, RadioGroup } from "@/components/base/radio/radio";
import { getCatalogModelFacts } from "./catalog";
import type { ModelProviderPreferenceSelection } from "./preferences";

type Quote = { confirmation: string; estimateUSD: number; count: number; body: Record<string, unknown> };

export function VerificationControls({
  ownerId,
  selected,
}: {
  ownerId: string;
  selected: ModelProviderPreferenceSelection;
}) {
  const [operation, setOperation] = useState("text-to-image");
  const [quote, setQuote] = useState<Quote>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const planner = operation === "plan" || operation === "segment-plan";
  const segment = operation === "segment-plan" || operation === "auto-segment";
  const alias = planner ? selected.chatOrchestrationModelAlias : selected.imageGenerationModelAlias;
  const model = getCatalogModelFacts(alias);
  const image = model?.image;
  const locked = busy || !!quote;

  async function check(body: Record<string, unknown>) {
    setBusy(true);
    setMessage("");
    setQuote(undefined);
    try {
      const response = await fetch("/api/model-providers/connectivity", {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "X-Kavero-Owner": ownerId,
          "X-Kavero-Check": "capability",
        },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) setMessage(data.error ?? "Verification unavailable.");
      else if (data.verified) setMessage("Verified for these settings.");
      else if (data.confirmation && data.estimateUSD > 0) setQuote({ ...data, body });
      else setMessage("No cost estimate available.");
    } catch {
      setMessage("Unable to confirm the result. A submitted check may be billable.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col items-start gap-4"
      onChange={() => setMessage("")}
      onSubmit={(event) => {
        event.preventDefault();
        if (locked) return;
        const fields = new FormData(event.currentTarget);
        const formats = String(fields.get("formats") ?? "").trim();
        const types = formats ? formats.split(",").map((item) => "image/" + item.trim().toLowerCase()) : [];
        void check({
          alias,
          operation,
          types,
          ...(planner || segment
            ? {}
            : {
                imageSize: fields.get("size"),
                aspectRatio: fields.get("ratio"),
                count: Number(fields.get("count")),
                background: fields.get("background") ?? "auto",
              }),
        });
      }}
    >
      <h3 className="text-headline-medium text-text-primary">Verify a selected model</h3>
      <p>
        Checks use generated test images. Personal connections require cost confirmation. The operator manages
        shared connections.
      </p>
      <RadioGroup
        aria-label="Operation"
        value={operation}
        isDisabled={locked}
        onChange={(value) => {
          setOperation(value);
          setMessage("");
        }}
      >
        <Radio value="text-to-image">Generate</Radio>
        <Radio value="canvas">Canvas</Radio>
        <Radio value="canvas-auto">Canvas cutout · automatic background</Radio>
        <Radio value="canvas-white">Canvas cutout · white background</Radio>
        <Radio value="canvas-black">Canvas cutout · black background</Radio>
        <Radio value="plan">Sequence planning</Radio>
        <Radio value="segment-plan">Auto Segment planning</Radio>
        <Radio value="auto-segment">Auto Segment isolation</Radio>
      </RadioGroup>
      <p className="text-body-medium text-text-primary">
        <bdi>{model?.displayLabel ?? alias}</bdi>
      </p>
      <div key={operation} className="grid w-full gap-4 md:grid-cols-2">
        {!planner && !segment && (
          <>
            <Input label="Output count" name="count" defaultValue="1" isDisabled={locked} />
            <Input
              label="Image size"
              name="size"
              defaultValue={image?.size.defaultSize ?? "1K"}
              hint={image?.size.presets.map((preset) => preset.value).join(", ")}
              isDisabled={locked}
            />
            <Input
              label="Aspect ratio"
              name="ratio"
              defaultValue="auto"
              hint="Use auto or a supported ratio such as 16:9"
              isDisabled={locked}
            />
            {image && image.provider !== "gemini" && (
              <Input
                label="Background"
                name="background"
                defaultValue="auto"
                hint="auto, opaque or transparent"
                isDisabled={locked}
              />
            )}
          </>
        )}
        <Input
          label="Reference formats"
          name="formats"
          defaultValue={segment ? "png" : ""}
          isDisabled={locked}
          hint={
            segment
              ? "One format, png, jpeg or webp"
              : "Leave blank for no references. Enter up to four in order, such as png,jpeg."
          }
        />
      </div>
      {quote ? (
        <>
          <p role="status">
            Estimated total {quote.estimateUSD} USD for up to {quote.count} provider requests. Actual charges
            may vary. This estimate expires in five minutes.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => void check({ ...quote.body, confirmation: quote.confirmation })}
            >
              Confirm and run check
            </Button>
            <Button type="button" variant="secondary" onClick={() => setQuote(undefined)}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <Button type="submit" variant="secondary" disabled={busy}>
          Check availability and cost
        </Button>
      )}
      <p role="status">{busy ? "Checking…" : message}</p>
    </form>
  );
}
