"use client";

import type { ReactNode } from "react";
import { ButtonLink } from "@/components/base/buttons/button";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import { BrandMark } from "@/components/brand";
import { brand } from "@/lib/brand";

export function AuthShell({ children, title, subtitle, footer, illustrationSrc = "/bg-image-assets/bg-in.jpg" }: {
  children: ReactNode; title?: string; subtitle?: string; footer?: ReactNode; illustrationSrc?: string;
}) {
  const fade = useScrollFade();
  return (
    <DirectionProvider locale="en-US">
      <main className="auth-ui grid h-svh bg-background-full text-text-primary lg:grid-cols-2">
        <section className="flex min-h-0 flex-col">
          <header className="flex shrink-0 items-center px-6 py-5 sm:px-8 lg:px-10">
            <ButtonLink href="/" variant="ghost" className="h-auto rounded-xl bg-background-full px-0 py-1 text-text-primary hover:bg-background-secondary-hover active:bg-background-secondary-hover" aria-label="Kavero home">
              <span className="inline-flex items-center gap-3">
                <BrandMark className="size-7 gap-1" tileClassName="bg-foreground-icon-primary" />
                <span className="text-headline-semibold">Kavero</span>
              </span>
            </ButtonLink>
          </header>
          <div className="relative min-h-0 flex-1">
            <div onScroll={fade.onScroll} onFocusCapture={event => {
              if ((event.target as HTMLElement).tagName === "H1") {
                event.currentTarget.scrollTop = 0;
                fade.reset();
              }
            }} className="h-full overflow-y-auto overscroll-contain" tabIndex={0} aria-label="Account access">
              <div className="flex min-h-full flex-col gap-8 px-6 pb-6 sm:px-8">
                <div className="mx-auto my-auto w-full max-w-md py-6">
                  {title ? <div className="mb-6 flex flex-col gap-2"><h1 className="text-title-1-semibold">{title}</h1>{subtitle ? <p className="text-body-regular text-text-secondary">{subtitle}</p> : null}</div> : null}
                  {children}
                </div>
                <footer className="mx-auto w-full max-w-md text-center text-caption-1-regular text-text-secondary">
                  {footer ?? "Generate images. Design on canvas."}
                </footer>
              </div>
            </div>
            <ScrollFade progress={fade.progress} surfaceClassName="from-background-full" />
          </div>
        </section>
        <aside className="hidden min-h-0 p-4 lg:block" aria-label="Created with Kavero">
          <div className="relative h-full overflow-hidden rounded-3xl border border-border-button-default bg-background-secondary-default">
            <img src={illustrationSrc} alt="" className="size-full object-cover" aria-hidden="true" />
            <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-background-full/95 via-background-full/10 to-transparent" aria-hidden="true" />
            <div className="absolute inset-x-0 bottom-0 flex flex-col gap-4 p-8 lg:p-10">
              <p className="text-caption-1-semibold text-text-secondary">YOUR CREATIVE WORKSPACE</p>
              <h2 className="max-w-sm text-title-1-semibold text-text-primary">Generate images.<br />Design on canvas.</h2>
              <p className="text-body-regular text-text-secondary">Created with {brand.imageLabel}</p>
            </div>
          </div>
        </aside>
      </main>
    </DirectionProvider>
  );
}
