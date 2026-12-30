"use client";
import { RiArrowLeftLine, RiCloudOffLine, RiInformationLine, RiSearchLine, RiTimeLine, RiUserLine } from "@remixicon/react";
import { AuthCard } from "@/components/application/auth/auth-card";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { Notification } from "@/components/base/notification/notification";
import { storageSettingsUrl, type StorageResultReason } from "@/modules/storage/connection";
import { StorageProviderIcon } from "@/modules/storage/components/storage-provider-icon";
import { StorageSpinner } from "./storage-view";

const copy: Record<StorageResultReason, { title: string; description: string }> = {
  error: { title: "We couldn’t connect your storage", description: "The connection couldn’t be completed. Please try again. Your existing files are safe." },
  cancelled: { title: "Connection cancelled", description: "You can connect your storage whenever you’re ready." },
  expired: { title: "This connection request expired", description: "Start a new connection request to continue." },
  "account-changed": { title: "Your Kavero account changed", description: "Start again with the Kavero account you want to connect storage to." },
  "sign-in": { title: "Sign in to connect storage", description: "Sign in to Kavero, then start a new storage connection." },
  "not-found": { title: "Page not found", description: "This storage page is unavailable. Return to storage to continue." },
};
export function StorageResultView({ reason, next = "/settings/storage", pending = false, failed = false, onRetry }: {
  reason: StorageResultReason; next?: string; pending?: boolean; failed?: boolean; onRetry?: () => void;
}) {
  const settings = storageSettingsUrl(next), canRetry = reason !== "sign-in" && reason !== "not-found";
  return <AuthCard title={copy[reason].title} description={copy[reason].description} headingClassName="text-title-1-semibold" className="max-w-md bg-background-secondary-default shadow-none"
    statusIcon={reason === "not-found" ? RiSearchLine : reason === "expired" ? RiTimeLine : reason === "cancelled" ? RiInformationLine : reason === "sign-in" || reason === "account-changed" ? RiUserLine : RiCloudOffLine}>
    <div className="flex flex-col gap-5">
      {reason !== "not-found" ? <div className="flex items-center gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-4"><StorageProviderIcon /><div className="flex flex-col gap-1"><p className="text-body-medium text-text-primary">Google Drive</p><p className="text-caption-1-regular text-text-secondary">Storage connection</p></div></div> : null}
      {failed ? <Notification title="The connection still couldn’t start" description="Please try again later, or return to storage." status="error" dismissible={false} className="pe-4 shadow-none" /> : null}
      {canRetry ? onRetry ? <Button className="h-12 w-full rounded-xl text-headline-medium" onClick={onRetry} disabled={pending} leadingIcon={pending ? StorageSpinner : undefined}>{pending ? "Connecting…" : "Try again"}</Button>
        : <ButtonLink className="h-12 w-full rounded-xl text-headline-medium" href={settings}>Try again</ButtonLink> : null}
      {reason === "sign-in" ? <ButtonLink className="h-12 w-full rounded-xl text-headline-medium" href={"/auth/login?" + new URLSearchParams({ next: settings })}>Sign in</ButtonLink> : null}
      <ButtonLink className="h-12 w-full rounded-xl text-headline-medium" variant={reason === "not-found" ? "primary" : "secondary"} href={settings} leadingIcon={RiArrowLeftLine}>Back to storage</ButtonLink>
    </div>
  </AuthCard>;
}
