import { LibraryQueryBoundary } from "@/modules/shared/library-query-boundary";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { brand } from "@/lib/brand";
import "./globals.css";

export const metadata: Metadata = {
  title: brand.name,
  description: brand.description,
  applicationName: brand.name,
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-US" dir="ltr" className="dark">
      <head>
        <link rel="preload" href="/fonts/inter/InterVariable.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body><DirectionProvider locale="en-US"><LibraryQueryBoundary>{children}</LibraryQueryBoundary></DirectionProvider></body>
    </html>
  );
}
