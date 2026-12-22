import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { storageResultReasons, storageReturnPath, type StorageResultReason } from "@/modules/storage/connection";
import { AuthShell } from "../../../auth/auth-shell";
import { StorageConnectionResult } from "../storage-connection-result";
export const metadata: Metadata = { title: "Storage connection | Kavero", robots: { index: false, follow: false } };
export default async function StorageConnectionResultPage({ searchParams }: { searchParams: Promise<{ status?: string; next?: string }> }) {
  const params = await searchParams;
  if (params.status === "not-found" || !storageResultReasons.includes(params.status as StorageResultReason)) notFound();
  return <AuthShell><StorageConnectionResult reason={params.status as StorageResultReason} next={storageReturnPath(params.next)} /></AuthShell>;
}
