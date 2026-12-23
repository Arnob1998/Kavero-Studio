"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { RiBookmarkLine, RiHistoryLine, RiSearchLine, RiSidebarFoldLine, RiStackLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { cx } from "@/utils/cx";
import type { GenerationRun } from "../types";

export function CreationLibrary({ runs, busy, onOpen, collapsed, onCollapse, children, history }: {
  history: { loading: boolean; more: boolean; listError: boolean; loadMore: () => void };
  runs: GenerationRun[];
  busy: boolean;
  onOpen: (run: GenerationRun) => void;
  collapsed: boolean;
  onCollapse: (value: boolean) => void;
  children: ReactNode;
}) {
  const [tab, setTab] = useState<string | null>(null);
  const active = tab ?? (runs.length || history.loading || history.listError ? "Recent" : "Saved prompts");
  const [query, setQuery] = useState("");
  const [mobile, setMobile] = useState(false);
  const fade = useScrollFade();
  const matches = runs.filter(run => (active !== "Sequences" || run.sequenceFrame) &&
    (run.prompt + " " + run.modelLabel).toLowerCase().includes(query.trim().toLowerCase()));
  const close = () => { setMobile(false); onCollapse(true); };
  return <>
    <Button size="small" variant="secondary" leadingIcon={RiHistoryLine}
      className={cx("fixed start-3 top-16 z-30 rounded-full", !collapsed && "min-[920px]:hidden")}
      onClick={() => { onCollapse(false); setMobile(window.innerWidth < 920); }}>
      Library
    </Button>
    <aside aria-label="Creation library" onKeyDown={e => { if (e.key === "Escape") close(); }}
      className={cx("fixed start-3 top-20 z-50 flex max-h-[calc(100dvh-6rem)] w-64 flex-col gap-2 rounded-3xl border border-border-button-default bg-background-primary-default p-2 shadow-xl",
        "min-[920px]:top-1/2 min-[920px]:z-30 min-[920px]:w-52 min-[920px]:-translate-y-1/2 min-[920px]:bg-background-primary-default/25 min-[920px]:backdrop-blur-xl xl:w-56",
        !mobile && "max-[920px]:hidden", collapsed && "hidden")}>
      <div className="flex shrink-0 items-center justify-between gap-1">
        {([["Recent", RiHistoryLine], ["Saved prompts", RiBookmarkLine], ["Sequences", RiStackLine]] as const).map(([name, icon]) =>
          <Button key={name} variant="secondary" size="small" iconOnly leadingIcon={icon} aria-pressed={active === name}
            aria-label={name} title={name}
            className={cx("size-9 rounded-xl border-transparent bg-transparent text-text-secondary shadow-none",
              active === name && "bg-accent-light text-accent-300 hover:bg-accent-light")}
            onClick={() => setTab(name)} />)}
        <Button variant="secondary" size="small" iconOnly leadingIcon={RiSidebarFoldLine}
          aria-label="Collapse library" title="Collapse library" className="border-transparent bg-transparent shadow-none" onClick={close} />
      </div>
      <h2 className="px-2 text-caption-1-medium text-text-secondary">{active}</h2>
      {active === "Saved prompts" ? children : <>
        <Input aria-label="Search history" placeholder="Search history" leadingIcon={RiSearchLine}
          value={query} onChange={setQuery} />
        <div className="relative flex min-h-0 flex-col">
          <div onScroll={fade.onScroll} className="grid max-h-[38dvh] min-h-0 gap-1 overflow-y-auto p-1">
            {matches.map(run => <Button key={run.id} variant="secondary" disabled={busy}
              className="h-auto min-w-0 justify-start rounded-xl border-transparent bg-transparent p-1 text-start shadow-none [&>span]:w-full [&>span]:min-w-0 [&>span]:px-0"
              onClick={() => { setMobile(false); onOpen(run); }}>
              <span className="flex w-full items-center gap-2 text-start">
                {run.images[0] && <img className="size-10 shrink-0 rounded-lg object-cover" alt="" loading="lazy" src={run.images[0].dataUrl} />}
                <span className="grid min-w-0">
                  <bdi className="truncate text-body-medium text-text-primary" title={run.prompt}>{run.prompt || run.modelLabel}</bdi>
                  <span className="truncate text-caption-1-regular text-text-secondary">{run.modelLabel}</span>
                </span>
              </span>
            </Button>)}
            {!matches.length && !history.loading && !history.listError && <p className="px-2 py-4 text-caption-1-regular text-text-secondary">
              {query ? "No matches in loaded history." : active === "Sequences" ? "Sequence frames will appear here." : "Saved images will appear here."}
            </p>}
            {history.loading && <p role="status" className="p-2 text-caption-1-regular text-text-secondary">Loading history...</p>}
            {!history.loading && (history.more || history.listError) && (
              <Button variant="secondary" size="small" onClick={history.loadMore}>
                {history.listError ? "Retry loading history" : "Load older results"}
              </Button>
            )}
          </div>
          <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
        </div>
        <Link href="/gallery" className="rounded-xl border-t border-separator-border p-2 text-caption-1-medium text-text-secondary outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring">
          View saved images in Gallery
        </Link>
      </>}
    </aside>
  </>;
}
