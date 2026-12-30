"use client";

import { useEffect, useState, type ReactNode } from "react";
import { RiCheckboxCircleLine, RiErrorWarningLine } from "@remixicon/react";
import { Notification, NotificationViewport } from "@/components/base/notification/notification";
import { Button } from "@/components/base/buttons/button";
import { cx } from "@/utils/cx";

type SaveNoticeProps = {
  title: string;
  detail?: ReactNode;
  retry?: () => void;
  busy?: boolean;
  unconfirmed?: boolean;
};

export function SaveNotice({ title, detail, retry, busy, unconfirmed }: SaveNoticeProps) {
  const [dismissed, setDismissed] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (retry || dismissed || paused) return;
    const timer = window.setTimeout(() => setDismissed(true), 5200);
    return () => window.clearTimeout(timer);
  }, [retry, dismissed, paused]);

  return (
    <NotificationViewport position="top-end" aria-label="Gallery saves"
      className={cx("top-16 end-3 sm:top-20 sm:end-4", retry && !dismissed ? "min-[920px]:w-48 xl:w-56" : "w-fit max-w-[calc(100vw-1.5rem)]")}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      {dismissed && retry ? (
        <Button key="retry" variant="secondary" size="small" leadingIcon={RiErrorWarningLine}
          className="ms-auto flex rounded-full" onClick={() => setDismissed(false)}>
          Unsaved images
        </Button>
      ) : (
        <Notification
          key="save"
          title={title}
          description={detail}
          status={retry || unconfirmed ? "error" : "information"}
          icon={retry || unconfirmed ? RiErrorWarningLine : RiCheckboxCircleLine}
          introDelay={0}
          dismissed={dismissed}
          onDismiss={() => setDismissed(true)}
          dismissible={!busy}
          closeLabel="Dismiss save notice"
          actions={retry ? [{ label: busy ? "Saving…" : "Retry save", onClick: busy ? undefined : retry }] : undefined}
          className="rounded-2xl bg-background-primary-default/85 py-3 ps-3 shadow-xl backdrop-blur-2xl [&>span:first-child]:size-8 [&>span:first-child]:rounded-xl"
        />
      )}
    </NotificationViewport>
  );
}
