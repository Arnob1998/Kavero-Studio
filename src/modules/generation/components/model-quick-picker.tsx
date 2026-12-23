"use client";

import type { ReactElement } from "react";
import Image from 'next/image';
import { RiArrowDownSLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type ModelQuickPickerOption = {
  value: string;
  label: string;
  description?: string;
  disabledReason?: string;
  location?: string;
  logo?: string;
};

type ModelQuickPickerProps = {
  label: string;
  icon: typeof RiArrowDownSLine;
  value: string;
  options: readonly ModelQuickPickerOption[];
  emptyLabel: string;
  onSelect: (value: string) => void;
  disabled?: boolean;
  footer?: ReactElement;
};

export function ModelQuickPicker({
  label,
  icon: Icon,
  value,
  options,
  emptyLabel,
  onSelect,
  disabled: blocked = false,
  footer,
}: ModelQuickPickerProps) {
  const selected = options.find((option) => option.value === value);
  const disabled = blocked || options.length === 0;

  return (
    <div className="grid min-w-0 gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <Button
            variant="secondary"
            size="small"
            className="group h-auto min-h-9 min-w-0 justify-start rounded-xl border-border-button-default bg-background-primary-default/30 px-1 py-1 sm:px-2 shadow-none hover:bg-background-secondary-hover disabled:opacity-100 [&>span]:w-full [&>span]:min-w-0"
            aria-label={`${label}: ${selected?.label ?? emptyLabel}${selected?.location ? ` \u2014 ${selected.location}` : ""}`}
            title={label + " · " + (selected?.label ?? emptyLabel)}
          >
            <span className="flex w-full min-w-0 items-center gap-1.5 text-start">
              {selected?.logo ? (
                <Image src={selected.logo} alt="" width={18} height={18} className="size-4 shrink-0 object-contain" />
              ) : (
                <Icon aria-hidden className="size-4 shrink-0 text-accent-400" />
              )}
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-caption-1-regular text-text-secondary">
                  <span className="sm:hidden">{label === "Prompt assistant" ? "Assistant" : "Image"}</span>
                  <span className="hidden sm:inline">{label}{selected?.location ? ` · ${selected.location}` : ""}</span>
                </span>
                <bdi className="line-clamp-2 text-caption-1-semibold text-balance whitespace-normal text-text-primary wrap-anywhere">
                  {selected?.label ?? emptyLabel}
                </bdi>
              </span>
              {!disabled && <RiArrowDownSLine aria-hidden className="hidden size-4 shrink-0 text-foreground-icon-secondary sm:block transition group-data-[state=open]:rotate-180" />}
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="max-h-[65svh] w-[min(380px,calc(100vw-24px))] overflow-y-auto">
          <DropdownMenuLabel className="text-[10px] uppercase tracking-[0.08em] text-white/42">
            {label}
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup value={value} onValueChange={next => { if (!options.find(option => option.value === next)?.disabledReason) onSelect(next); }}>
            {options.map((option) => (
              <DropdownMenuRadioItem
                key={option.value}
                value={option.value}
                disabled={Boolean(option.disabledReason)}
                className="block"
              >
                <span className="flex items-start gap-3">{option.logo&&<Image src={option.logo} alt="" width={24} height={24} className="mt-1 h-6 w-6 shrink-0 object-contain"/>}<span className="min-w-0">
                  <span className="block truncate text-[12px] font-extrabold text-white/88">{option.label}</span>
                  {option.description ? (
                    <span className="mt-0.5 block whitespace-normal text-[10px] font-semibold text-white/42">
                      {option.description}
                    </span>
                  ) : null}
                  {option.disabledReason && <span className="mt-1 block whitespace-normal text-[10px] text-amber-200/80">{option.disabledReason}</span>}
                </span></span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {footer && <DropdownMenuItem asChild>{footer}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
