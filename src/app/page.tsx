import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { brand } from "@/lib/brand";
import { HomeContent } from "./home-content";
import { AuthReturnBridge } from "./auth/auth-return-bridge";
import { legacyAuthDestination } from "@/lib/auth/feedback";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Kavero | Generate images. Design on canvas.",
  description: "Generate images, shape them on canvas, and keep your creative work together. An open-source workspace with your choice of AI and storage.",
  applicationName: brand.name,
};
type HomePageParams = { tab?: string; code?: string; token_hash?: string; error?: string; error_code?: string; flow?: string; type?: string; next?: string };
type HomePageProps = { searchParams?: Promise<HomePageParams> | HomePageParams };
export default async function HomePage({searchParams}:HomePageProps = {}) {
  const params=searchParams?await searchParams:{};
  const authParams = new URLSearchParams(Object.entries(params).filter((entry): entry is [string,string] => typeof entry[1] === "string"));
  const authDestination = legacyAuthDestination(authParams);
  if (authDestination) redirect(authDestination);
  if(params.tab==="apps"||params.tab==="learn") redirect("/dashboard?tab="+params.tab);
  return <><AuthReturnBridge/><HomeContent/></>;
}
