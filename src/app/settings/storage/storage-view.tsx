"use client";
import { RiArrowRightUpLine, RiCheckboxCircleLine, RiFolderLine, RiInformationLine, RiLoader4Line, RiRefreshLine, RiShieldCheckLine, RiPlugLine } from "@remixicon/react";
import { RadioGroup } from "@/components/base/radio/radio";
import { RadioCard } from "@/components/base/radio/radio-card";
import { AlertDialog } from "@/components/base/modal/modal";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { LinkButton } from "@/components/base/buttons/link-button";
import { Notification } from "@/components/base/notification/notification";
import { BrandMark } from "@/components/brand";
import { cx } from "@/utils/cx";
import { storageSettingsUrl, type StorageConnectionPhase, type StorageConnectionStatus, type StorageNotice } from "@/modules/storage/connection";
export function StorageProviderIcon({ provider = "google-drive", className }: { provider?: "google-drive" | "kavero-managed"; className?: string }) {
  return <span aria-hidden className={cx("inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-primary-default p-2", className)}>
    {provider === "google-drive" ? <img src="/icons/brands/google-drive.svg" alt="" className="size-full object-contain" /> : <BrandMark className="size-full gap-1" tileClassName="bg-foreground-icon-primary" />}
  </span>;
}
export function StorageSpinner({ className }: { className?: string }) { return <RiLoader4Line aria-hidden className={cx("animate-spin", className)} />; }
const labels: Record<StorageConnectionPhase, string> = { checking: "Checking connection", disconnected: "Not connected", connected: "Connected", reconnect: "Reconnect needed", "missing-folder": "Folder unavailable", unavailable: "Status unavailable", managed: "Managed by Kavero" };
export interface StorageViewProps {
  phase: StorageConnectionPhase; status: StorageConnectionStatus | null; notice: StorageNotice; isConnecting: boolean; isDisconnecting: boolean; confirmDisconnect: boolean; next: string; signInRequired?: boolean;
  onSwitch?: () => void; chooser?: boolean; local?: boolean; driveEnabled?: boolean; confirmDrive?: boolean;
  onConnect: () => void; onCheck: () => void; onAskDisconnect: () => void; onCloseDisconnect: () => void; onDisconnect: () => Promise<void>;
}
export function StorageView(props: StorageViewProps) {
  const { phase, status, notice, isConnecting, isDisconnecting, confirmDisconnect } = props;
  const managed = phase === "managed", connected = phase === "connected", provider = managed ? "kavero-managed" : "google-drive", providerName = managed ? props.local ? "Local storage" : "Kavero Storage" : "Google Drive";
  const pending = isConnecting || isDisconnecting || phase === "checking", attention = phase === "reconnect" || phase === "missing-folder";
  const feedback = notice ? <Notification status={notice.kind} title={notice.title} description={notice.text} dismissible={false} className="pe-4 shadow-none" /> : null;
  return <section className="storage-ui flex flex-col gap-6" aria-label="Storage connections">
    {!confirmDisconnect ? feedback : null}
    {props.confirmDrive && <Notification status="information" title="Google Drive connected" description="Your Studio destination is unchanged. Choose where to save to start using Drive." dismissible={false} />}
    <div className="flex flex-col gap-2"><h2 className="text-title-3-semibold text-text-primary">{managed ? "Your workspace storage" : connected ? "Connected storage" : "Connect storage"}</h2>
      <p className="max-w-2xl text-body-regular text-text-secondary">{managed ? "Your files use the storage configured for this installation." : "Choose a provider for your images and design assets."}</p></div>
    <div className="overflow-hidden rounded-3xl border border-border-button-default bg-background-secondary-default">
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-caption-1-semibold text-text-tertiary">{managed ? "WORKSPACE STORAGE" : "STORAGE PROVIDER"}</p>
          <span role="status" className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption-1-medium", connected ? "bg-notification-success-background text-notification-success-foreground" : attention ? "bg-notification-information-background text-notification-information-foreground" : "bg-background-primary-default text-text-secondary")}>
            {pending ? <StorageSpinner className="size-3.5" /> : connected ? <RiCheckboxCircleLine className="size-3.5" aria-hidden /> : null}{isConnecting ? "Connecting" : isDisconnecting ? "Disconnecting" : labels[phase]}</span></div>
        <RadioGroup aria-label="Storage provider" value={provider} onChange={() => {}} isDisabled={pending}>
          <RadioCard value={provider} aria-label={providerName} className="rounded-2xl border-border-button-default bg-background-primary-default px-4 py-4"
            title={<span className="flex items-center gap-3"><StorageProviderIcon provider={provider} /><span className="text-headline-semibold">{providerName}</span></span>}
            description={<span className="ms-13 block whitespace-normal text-body-regular text-text-secondary">{managed ? "Storage managed for your Kavero workspace." : "Save to a dedicated folder in your account."}</span>} />
        </RadioGroup>
        {attention ? <div className="flex items-start gap-3 rounded-xl bg-background-primary-default p-4 text-body-regular text-text-secondary"><RiInformationLine className="mt-0.5 size-5 shrink-0 text-foreground-icon-secondary" aria-hidden />
          <p>{phase === "missing-folder" ? "The connected folder is no longer available. Reconnect your storage to choose a fresh destination." : "This provider needs your permission again before Kavero can save new files."}</p></div> : null}
        {status?.connection && phase !== "disconnected" ? <dl className="grid gap-4 border-t border-separator-border pt-5 sm:grid-cols-2">
          <div className="flex flex-col gap-1"><dt className="text-caption-1-medium text-text-tertiary">Account</dt><dd className="break-all text-body-medium text-text-primary"><bdi dir="ltr">{status.connection.googleEmail ?? "Account details unavailable"}</bdi></dd></div>
          <div className="flex flex-col gap-1"><dt className="text-caption-1-medium text-text-tertiary">Folder</dt><dd className="flex items-start gap-2 text-body-medium text-text-primary"><RiFolderLine className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden />
            {connected ? <LinkButton href={`https://drive.google.com/drive/folders/${encodeURIComponent(status.connection.folderId)}`} target="_blank" rel="noopener noreferrer" className="whitespace-normal text-start text-text-primary" trailingIcon={RiArrowRightUpLine}>{status.connection.folderName}</LinkButton> : status.connection.folderName}</dd></div></dl> : null}
        <div className="flex items-start gap-3 border-t border-separator-border pt-5"><RiShieldCheckLine className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden />
          <p className="text-body-regular text-text-secondary">{managed ? "Your images and design assets stay with your workspace." : "Kavero requests access to files created or selected for it. Your existing files stay in your storage account."}</p></div>
      </div>
      <div className="flex flex-col gap-3 border-t border-separator-border bg-background-primary-default px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="text-caption-1-regular text-text-secondary">{managed ? "Configured for this installation" : connected && status ? `${status.usage.used} generation${status.usage.used === 1 ? "" : "s"} in your history` : "You’ll continue to your provider to approve access."}</p>
        <div className="flex flex-wrap gap-2">
          {connected || managed ? <ButtonLink href={props.next === "/settings/storage" ? "/gallery" : props.next} variant="secondary" className="h-10 rounded-xl" trailingIcon={RiArrowRightUpLine}>{props.next === "/settings/storage" ? "Open Gallery" : "Return to work"}</ButtonLink> : null}
          {connected ? <Button variant="secondary" className="h-10 rounded-xl" onClick={props.onAskDisconnect} disabled={pending} leadingIcon={RiPlugLine}>Disconnect</Button> : null}
          {phase === "unavailable" ? props.signInRequired ? <ButtonLink className="h-10 rounded-xl" href={"/auth/login?" + new URLSearchParams({ next: storageSettingsUrl(props.next) })}>Sign in</ButtonLink>
            : <Button className="h-10 rounded-xl" variant="secondary" onClick={props.onCheck} disabled={pending} leadingIcon={RiRefreshLine}>Retry connection check</Button> : null}
          {props.chooser && (!props.driveEnabled || managed || connected || phase === "unavailable" || attention) && <Button variant="secondary" disabled={pending} onClick={props.onSwitch}>{props.confirmDrive ? "Choose where to save" : "Switch storage"}</Button>}
          {!managed && props.driveEnabled !== false && phase !== "unavailable" && !connected ? <Button className="h-10 rounded-xl" onClick={props.onConnect} disabled={pending} leadingIcon={isConnecting ? StorageSpinner : undefined} trailingIcon={!isConnecting ? RiArrowRightUpLine : undefined}>{isConnecting ? "Connecting…" : attention ? "Reconnect storage" : "Connect storage"}</Button> : null}
        </div>
      </div>
    </div>
    {!managed ? <p className="text-caption-1-regular text-text-tertiary">Connecting storage is separate from signing in to Kavero. You can choose the account you want to use.</p> : null}
    <AlertDialog isOpen={confirmDisconnect} onOpenChange={open => { if (!open) props.onCloseDisconnect(); }} variant="default" icon={RiPlugLine} title="Disconnect storage?"
      description={`Kavero will stop using this connection. Your files will remain in ${providerName}.`} confirmLabel="Disconnect" cancelLabel="Keep connected" pendingLabel="Disconnecting…" onConfirm={props.onDisconnect} onCancel={props.onCloseDisconnect}>
      {confirmDisconnect ? feedback : null}
      {confirmDisconnect && notice?.kind === "error" ? <Button variant="secondary" onClick={props.onCheck} leadingIcon={RiRefreshLine}>Check connection</Button> : null}
    </AlertDialog>
  </section>;
}
