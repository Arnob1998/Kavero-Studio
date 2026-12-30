"use client";

import { Focusable } from "react-aria-components";
import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  RiAspectRatioLine, RiBrainLine, RiCheckLine, RiCloseLine, RiExpandDiagonalLine,
  RiImageLine, RiMultiImageLine, RiSparklingLine,
} from "@remixicon/react";
import { Button, type ButtonProps } from "@/components/base/buttons/button";
import { useDismissOnOutsidePress } from "@/utils/use-dismiss-on-outside-press";
import { Tooltip, TooltipTrigger } from "@/components/base/tooltip/tooltip";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import type { BrowserImageModel } from "@/modules/model-providers/image-browser";
import { cx } from "@/utils/cx";
import type { SettingKey } from "../types";

type Parameter = Exclude<SettingKey, "model">;
type Option = { value: string; label: string; hint?: string };
type Definition = {
  key: Parameter;
  label: string;
  title: string;
  description: string;
  icon: typeof RiImageLine;
  options: Option[];
};

const aspects: Record<string, string> = {
  auto: "Model default", "1:1": "Square", "9:16": "Story", "16:9": "Widescreen",
  "3:4": "Portrait", "4:3": "Landscape", "3:2": "Photo", "2:3": "Poster",
  "5:4": "Print", "4:5": "Social post", "21:9": "Cinema", "4:1": "Banner",
  "1:4": "Tall banner", "8:1": "Panorama", "1:8": "Vertical strip",
};

const titleCase = (value: string) => value === "provider-managed" ? "Auto" : value.charAt(0).toUpperCase() + value.slice(1);

function definitions(model: BrowserImageModel): Definition[] {
  return [
    {
      key: "count", label: "Images", title: "Images per run", icon: RiMultiImageLine,
      description: "Choose how many variations to create from this prompt. More images can cost more.",
      options: model.featureCountPresets["standalone-generate"].map(n => ({ value: String(n), label: String(n) })),
    },
    {
      key: "aspect", label: "Ratio", title: "Aspect ratio", icon: RiAspectRatioLine,
      description: "Auto follows your reference image or the model default.",
      options: model.featureAspectRatios["standalone-generate"].map(value => ({
        value, label: titleCase(value), hint: aspects[value],
      })),
    },
    {
      key: "quality", label: "Size", title: "Output size", icon: RiExpandDiagonalLine,
      description: "Larger images capture finer detail and take more space to save.",
      options: model.fixedResolutionWarning ? [] : model.size.presets.map(({ value, label }) => ({
        value, label, hint: value === "1K" ? "Everyday images" : value === "2K" ? "Sharper detail" : value === "4K" ? "Large prints" : undefined,
      })),
    },
    {
      key: "thinking", label: "Thinking", title: "Image reasoning", icon: RiBrainLine,
      description: "Choose how much planning the model does before it draws.",
      options: model.reasoning.values.map(value => ({
        value, label: titleCase(value), hint: value === "fast" ? "Quick drafts" : value === "balanced" ? "Balance speed and detail" : value === "deep" ? "Plan complex scenes" : undefined,
      })),
    },
    {
      key: "providerQuality", label: "Quality", title: "Image quality", icon: RiSparklingLine,
      description: "Higher quality can improve detail at the same size, but may cost more.",
      options: model.quality.values.map(value => ({ value, label: titleCase(value) })),
    },
    {
      key: "background", label: "Background", title: "Image background", icon: RiImageLine,
      description: "Use transparency for cutouts or keep a solid background for a finished image.",
      options: model.background.values.map(value => ({
        value, label: titleCase(value), hint: value === "auto" ? "Let the model decide" : value === "transparent" ? "No background" : "Filled background",
      })),
    },
  ];
}

function Frame({ value }: { value: string }) {
  const [w, h] = value === "auto" ? [1, 1] : value.split(":").map(Number);
  const scale = 26 / Math.max(w, h);
  return <svg aria-hidden className="h-5 w-8" viewBox="0 0 32 28">
    <rect x={16 - w * scale / 2} y={14 - h * scale / 2} width={w * scale} height={h * scale}
      rx="2" stroke="currentColor" strokeWidth="1.6" strokeDasharray={value === "auto" ? "3 3" : undefined}
      fill="currentColor" fillOpacity=".1" />
  </svg>;
}

function Choices({ definition, selected, choose, close }: {
  definition: Definition; selected: string; choose: (value: string) => void; close: () => void;
}) {
  const fade = useScrollFade();
  const aspect = definition.key === "aspect";
  const count = definition.key === "count";
  return <>
    <div className="flex shrink-0 items-center justify-between gap-2 px-1">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-body-medium text-text-primary">{definition.title}</h2>
        <p className="hidden text-caption-1-regular text-text-secondary @xl:block">{definition.description}</p>
      </div>
      <Button iconOnly size="small" variant="secondary" className="border-0 bg-transparent shadow-none"
          leadingIcon={RiCloseLine} aria-label="Close settings" onClick={close} />
    </div>
    <div className="relative flex min-h-0 flex-col">
      <div onScroll={fade.onScroll} className={cx("grid min-h-0 gap-1 overflow-y-auto p-1",
        aspect ? "grid-cols-4 @xs:grid-cols-5 @2xl:grid-cols-8" :
        count ? "grid-cols-5 @xl:grid-cols-9" : "flex flex-wrap")}>
        {definition.options.map(({ value, label, hint }) => {
          const active = selected === value;
          return <Button key={value} variant="secondary" aria-pressed={active}
            aria-label={hint ? `${label}, ${hint}` : label}
            className={cx("min-w-0 rounded-lg border-transparent bg-transparent px-0 text-body-medium text-text-secondary shadow-none hover:bg-background-secondary-hover hover:text-text-primary",
              aspect ? "h-14" : count ? "h-10" : "h-auto min-h-11 flex-auto px-2 py-2",
              active && "border-accent-500 bg-accent-light text-text-primary hover:bg-accent-light")}
            onClick={() => choose(value)}>
            <span className={cx("flex items-center gap-1", aspect && "flex-col")}>
              {aspect && <Frame value={value} />}
              {active && !aspect && !count && <RiCheckLine aria-hidden className="size-4 text-accent-400" />}
              <bdi dir="ltr">{label}</bdi>
              {hint && <span className={cx("hidden text-caption-1-regular text-text-secondary", !aspect && "@xl:inline")}>{hint}</span>}
            </span>
          </Button>;
        })}
      </div>
      <ScrollFade progress={fade.progress} surfaceClassName="from-surface" />
    </div>
  </>;
}

function ParameterTrigger({ definition, hideHelp, ...props }: ButtonProps & { definition: Definition; hideHelp: boolean }) {
  return <TooltipTrigger delay={350} isDisabled={hideHelp}>
    <Focusable><Button {...props} /></Focusable>
    <Tooltip placement="top" size="md" showArrow={false} className="bg-surface">
      <strong className="block text-body-medium">{definition.title}</strong>{definition.description}
    </Tooltip>
  </TooltipTrigger>;
}

export function GenerationSettings({ model, settings, onSelect, sequence = false, locked = false }: {
  sequence?: boolean;
  locked?: boolean;
  model: BrowserImageModel;
  settings: Record<SettingKey, string>;
  onSelect: (key: Parameter, value: string) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [open, setOpen] = useState<Parameter | null>(null);
  const available = definitions(model).filter(item => item.options.length > 1 && (!sequence || item.key !== "count"));
  const current = available.find(def => def.key === open);
  useDismissOnOutsidePress(!!current, () => setOpen(null), [bar]);
  useLayoutEffect(() => {
    if (!open) return;
    const choice = bar.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    choice?.focus({ preventScroll: true });
    choice?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  function close() {
    bar.current?.querySelector<HTMLElement>(`[data-parameter="${open}"]`)?.focus({ preventScroll: true });
    setOpen(null);
  }

  if (!available.length) return null;
  return <div ref={bar} role="group" aria-label="Generation controls"
    onKeyDown={event => {
      if (event.key === "Escape" && current) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(null);
    }}
    className="@container min-w-0 border-b border-separator-border px-2">
    {current && (
      <div key={current.key} id={panelId} role="region" aria-label={current.title}
        className="flex max-h-[clamp(9rem,100dvh-26rem,38dvh)] sm:max-h-[38dvh] flex-col gap-1 border-b border-separator-border py-2 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1">
        <Choices definition={current} selected={settings[current.key]} close={close}
          choose={value => { onSelect(current.key, value); close(); }} />
      </div>
    )}
    <div className="flex flex-wrap gap-1 py-2">
      {available.map(def => {
        const selected = def.options.find(o => o.value === settings[def.key]) ?? def.options[0];
        const active = current?.key === def.key;
        return (
            <ParameterTrigger key={def.key} aria-expanded={active} aria-controls={active ? panelId : undefined}
              disabled={locked} onClick={() => setOpen(active ? null : def.key)}
              definition={def} data-parameter={def.key} hideHelp={!!current} variant="secondary" aria-label={def.title} aria-description={selected.label} leadingIcon={def.icon}
              className={cx("h-11 min-w-22 flex-1 @md:min-w-16 [&>span]:min-w-0 [&>span]:px-0 gap-2 rounded-xl border-transparent bg-transparent px-1 text-text-secondary shadow-none",
                "[&>svg]:hidden @2xl:[&>svg]:block", active && "bg-accent-light text-accent-300 hover:bg-accent-light")}>
              <span className="flex min-w-0 flex-col items-start gap-0.5">
                <span className="max-w-full truncate text-caption-1-medium">{def.label}</span>
                <bdi className="text-caption-1-semibold text-text-primary" dir="ltr">{selected.label}</bdi>
              </span>
            </ParameterTrigger>
        );
      })}
    </div>
  </div>;
}
