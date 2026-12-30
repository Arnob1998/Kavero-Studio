import { BrandMark } from "@/components/brand";
import { cx } from "@/utils/cx";

export function StorageProviderIcon({ provider = "google-drive", className }: { provider?: "google-drive" | "kavero-managed"; className?: string }) {
  return <span aria-hidden className={cx("inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-primary-default p-2", className)}>
    {provider === "google-drive" ? <img src="/icons/brands/google-drive.svg" alt="" className="size-full object-contain" /> : <BrandMark className="size-full gap-1" tileClassName="bg-foreground-icon-primary" />}
  </span>;
}
