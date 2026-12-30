"use client";

import { useEffect, useRef, useState } from "react";
import { RiArrowRightUpLine, RiArrowRightLine } from "@remixicon/react";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/base/modal/modal";
import { storageConnectUrl, storageResultUrl, storageReturnPath } from "@/modules/storage/connection";
import { StorageProviderIcon } from "./storage-provider-icon";
import { startStorageConnection } from "../start-storage-connection";
import { cx } from "@/utils/cx";
import { RadioGroup } from "@/components/base/radio/radio";
import { RadioCard } from "@/components/base/radio/radio-card";
import { RiHardDrive2Line } from "@remixicon/react";
import { storageSettingsUrl } from "@/modules/storage/connection";
import { chooseStorage, storageOptions } from "../storage-actions";

type Props = { next: string; label?: string; reconnect?: boolean; onLeaveDraft?: () => void };

export function StorageButton({ label = "Connect storage", ...props }: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="secondary" onClick={() => setOpen(true)}>{label}</Button>
    {open && <StorageDialog {...props} close={() => setOpen(false)} />}
  </>;
}

export function StorageDialog({ next, close, onLeaveDraft, reconnect = false }: Props & { close: () => void }) {
  const active = useRef(true);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const destination = storageReturnPath(next);
  useEffect(() => {
    active.current = true;
    const restore = () => { lock.current = false; setBusy(false); };
    window.addEventListener("pageshow", restore);
    return () => { active.current = false; window.removeEventListener("pageshow", restore); };
  }, []);
  async function submit(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure("");
    try { await action(); }
    catch {
      if (!active.current) return;
      lock.current = false;
      setBusy(false);
      setFailure("We couldn’t confirm the change. Check storage settings before trying again.");
    }
  }
  const [options, setOptions] = useState<Awaited<ReturnType<typeof storageOptions>>>();
  const [selected, select] = useState("kavero-managed");
  const [authorize, setAuthorize] = useState(false);
  useEffect(() => {
    let cancelled = false;
    storageOptions().then(value => {
      if (cancelled) return;
      setOptions(value);
      select(reconnect || (value.folder && new URLSearchParams(window.location.search).get("storage") === "connected") || !value.managed ? "google-drive" : value.current === "google-drive" && value.drive ? value.current : "kavero-managed");
    }).catch(() => { if (!cancelled) setFailure("Couldn’t check storage. Close this window and try again."); });
    return () => { cancelled = true; };
  }, [reconnect]);
  if (!options || ((!options.drive || options.driveError) && (!options.managed || reconnect))) return (
    <Modal isOpen size="sm" onOpenChange={open => { if (!open) close(); }}>
      <ModalHeader title="Storage" description={failure || (options?.driveError ? "Couldn’t check Drive. Close and try again." : options ? "Google Drive isn’t configured on this server." : "Checking available storage…")} />
    </Modal>
  );
  if (options.managed && !authorize && !reconnect) {
    const drive = selected === "google-drive";
    const name = options.local ? "Local storage" : "Studio storage";
    const action = drive && !options.folder ? "Continue" : drive ? "Use Google Drive" : options.local ? "Use local storage" : "Use Studio storage";
    return <Modal isOpen isDismissable={!busy} isKeyboardDismissDisabled={busy} onOpenChange={open => { if (!open && !busy) close(); }}>
      <ModalHeader showCloseButton={!busy} title={<span className="text-title-3-semibold">Choose storage</span>} description="Where should Studio save your new work?" />
      <ModalBody className="flex flex-col gap-4">
        <RadioGroup aria-label="Storage destination" value={selected} onChange={select} isDisabled={busy}>
          <div className="grid gap-3 sm:grid-cols-2">
            <RadioCard className={({ isSelected }) => cx("items-start gap-1 rounded-xl", isSelected && "border-accent-500 bg-accent-50")} value="kavero-managed"
              title={<span className="flex flex-col gap-2"><RiHardDrive2Line aria-hidden className="size-6 text-foreground-icon-secondary" />{name}</span>}
              description={<span className="whitespace-normal text-caption-1-regular">{options.local ? "On this Studio server" : "Managed by this installation"}</span>} />
            {options.drive && <RadioCard className={({ isSelected }) => cx("items-start gap-1 rounded-xl", isSelected && "border-accent-500 bg-accent-50")} value="google-drive"
              title={<span className="flex flex-col gap-2"><StorageProviderIcon className="size-6 border-0 p-0" />Google Drive</span>}
              description={<span className="whitespace-normal text-caption-1-regular">In your Google account</span>} />}
          </div>
        </RadioGroup>
        {drive && options.driveError && <p role="alert" className="text-body-regular text-text-error-primary">Couldn’t check Drive. Close and try again.</p>}
        {drive && options.email && <bdi className="break-all text-body-medium text-text-primary">{options.email}</bdi>}
        <p className="text-body-regular text-text-secondary">Existing files stay where they are. You can switch again in Storage settings.</p>
        {drive && options.localGeneration && <p className="text-caption-1-regular text-text-secondary">Local GPU results need to be downloaded when using Drive.</p>}
        {failure && <p role="alert" className="text-body-regular text-text-error-primary">{failure}</p>}
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
        <Button disabled={busy || (drive && options.driveError)} onClick={() => {
          if (drive && !options.folder) return setAuthorize(true);
          void submit(async () => {
            if (!await chooseStorage(options.owner, selected, options.folder)) throw Error();
            if (!active.current) return;
            if (onLeaveDraft) onLeaveDraft();
            else window.location.assign(destination);
          });
        }}>{busy ? "Saving…" : action}</Button>
      </ModalFooter>
    </Modal>;
  }
  const target = options.current === "google-drive" || reconnect ? destination : storageSettingsUrl(destination);

  return <Modal size="sm" isOpen isDismissable={!busy} isKeyboardDismissDisabled={busy} onOpenChange={open => { if (!open && !busy) close(); }}>
    <ModalHeader className="relative text-center [&>button]:absolute [&>button]:end-4" showCloseButton={!busy} title={
      <span className="flex flex-col items-center gap-5 text-title-3-semibold">
        <span className="flex items-center gap-3">
          <StorageProviderIcon provider="kavero-managed" className="size-14 p-3" />
          <RiArrowRightLine aria-hidden className="size-5 text-accent-500 rtl:rotate-180" />
          <StorageProviderIcon className="size-14 p-3" />
        </span>
        {reconnect ? "Reconnect Google Drive" : "Connect Google Drive"}
      </span>
    } />
    <ModalBody className="flex flex-col gap-4 text-center">
      <p className="text-body-regular text-text-secondary">{reconnect ? "Choose the original Google account to restore access to its files." : "Save images and design assets in a Kavero folder in your Drive. You stay in control of your files."}</p>
      {failure && <p role="alert" className="text-body-regular text-text-error-primary">{failure}</p>}
      {onLeaveDraft ? <ButtonLink className="w-full" target="_blank" rel="noopener noreferrer" href={storageConnectUrl("/settings/storage")} onClick={onLeaveDraft} trailingIcon={RiArrowRightUpLine}>Continue with Google</ButtonLink> :
      <Button className="w-full" disabled={busy} trailingIcon={RiArrowRightUpLine} onClick={() => void submit(async () => {
        const result = await startStorageConnection(target).catch(() => ({ reason: "error" as const }));
        if (active.current) window.location.assign("url" in result ? result.url : storageResultUrl(result.reason, target));
      })}>{busy ? "Connecting…" : "Continue with Google"}</Button>}
      <p className="text-caption-1-regular text-text-tertiary">{onLeaveDraft ? "Connect in a new tab, then return here to keep your draft." : "You can disconnect in Storage settings."}</p>
    </ModalBody>
  </Modal>;
}
