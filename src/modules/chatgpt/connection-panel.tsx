"use client";

import { useEffect, useState } from "react";
import { RiLinkUnlinkM, RiRefreshLine } from "@remixicon/react";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import Image from "next/image";
import { SocialButton } from "@/components/base/social-button/social-button";
import { cx } from "@/utils/cx";
import { type ChatGPTStatus, useModelProviderSettings } from "@/modules/model-providers/browser-settings";

export function ChatGPTOverview() {
  const { settings } = useModelProviderSettings();
  const plan = settings?.chatgpt;
  if (!plan) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-separator-border p-5">
      <div className="flex min-w-0 items-center gap-3">
        <Image width={48} height={48} src="/llm-providers/openai.png" alt="" className="size-9 rounded-xl bg-background-secondary-default p-1.5" />
        <div className="grid min-w-0 gap-1">
          <span className="text-body-medium text-text-primary">ChatGPT</span>
          <bdi className="truncate text-caption-1-regular text-text-secondary">{plan.email ?? (plan.error ? "Connection unavailable" : "Optional prompt assistant")}</bdi>
        </div>
      </div>
      <ButtonLink size="small" variant="secondary" href="/settings/models?source=cloud#chatgpt">
        {plan.id ? "Manage connection" : "Set up ChatGPT"}
      </ButtonLink>
    </div>
  );
}

const notices: Record<string, string> = {
  cancelled: "Sign-in cancelled. Your model selections are unchanged.",
  failed: "Couldn’t complete that action. Check your Studio session and ChatGPT plan permissions, then try again.",
  unconfirmed: "Disconnected in Studio. We couldn’t confirm revocation. Remove access in ChatGPT settings too.",
  "models-unavailable": "Couldn’t load your ChatGPT models. Refresh the list or reconnect your account.",
};

export function ChatGPTPanel({ plan }: { plan: ChatGPTStatus }) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("chatgpt");
    if (result) {
      if (Object.hasOwn(notices, result)) setNotice(notices[result]);
      url.searchParams.delete("chatgpt");
      window.history.replaceState(window.history.state, "", url);
    }
    const reset = () => { setBusy(""); setConfirm(false); };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  const count = plan.models?.length ?? 0;
  const connected = Boolean(plan.id);
  return (
    <section id="chatgpt" aria-labelledby="chatgpt-title" className="grid min-w-0 gap-4 rounded-3xl border border-border-button-default bg-background-primary-default p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Image width={48} height={48} src="/llm-providers/openai.png" alt="" className="size-12 shrink-0 rounded-2xl bg-background-secondary-default p-2" />
          <div className="grid min-w-0 gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="chatgpt-title" className="text-title-3-semibold text-text-primary">ChatGPT</h2>
              <span className={cx("rounded-full px-2 py-0.5 text-caption-1-medium", connected ? "bg-accent-500/10 text-accent-500" : "bg-background-secondary-default text-text-secondary")}>
                {connected ? "Connected" : "Plus or Pro"}
              </span>
            </div>
            <bdi className="truncate text-body-2-regular text-text-secondary">{plan.email ?? "Use your plan to refine prompts in Generate."}</bdi>
          </div>
        </div>
        {!plan.error && <form method="post" action="/api/chatgpt/start" className="flex flex-wrap items-center gap-2"
          onSubmit={event => {
            if (busy) { event.preventDefault(); return; }
            setBusy((event.nativeEvent as SubmitEvent).submitter?.getAttribute("formaction") ?? "start");
          }}>
          {connected ? confirm ? <>
            <Button size="small" variant="ghost" disabled={!!busy} onClick={() => setConfirm(false)}>Cancel</Button>
            <Button size="small" type="submit" variant="danger" formAction="/api/chatgpt/disconnect" name="connection" value={plan.id} aria-disabled={!!busy}>
              {busy ? "Disconnecting…" : "Confirm disconnect"}
            </Button>
          </> : <>
            <Button size="small" variant="secondary" type="submit" formAction="/api/chatgpt/refresh" leadingIcon={RiRefreshLine} disabled={!!busy}>
              {busy ? "Refreshing…" : "Refresh models"}
            </Button>
            <Button size="small" variant="ghost" leadingIcon={RiLinkUnlinkM} disabled={!!busy} onClick={() => setConfirm(true)}>Disconnect</Button>
          </> : <>
            <SocialButton type="submit" brand="custom" appearance="white" className="w-auto max-w-full px-4" disabled={!!busy}
              config={{ label: "ChatGPT", icon: <Image src="/llm-providers/openai.png" width={20} height={20} alt="" /> }}>
              {busy ? "Opening ChatGPT..." : "Continue with ChatGPT"}
            </SocialButton>
            {plan.returning && <Button type="submit" variant="ghost" formAction="/api/chatgpt/different" disabled={!!busy}>Use another account</Button>}
          </>}
        </form>}
      </div>
      <div className="grid gap-3 border-t border-separator-border pt-4 sm:grid-cols-2 sm:gap-6">
        <div className="grid content-start gap-1">
          <h3 className="text-body-medium text-text-primary">{connected ? `${count} ${count === 1 ? "model" : "models"} available` : "Prompt assistance"}</h3>
          <p className="text-body-2-regular text-text-secondary">{connected && !count ? "Refresh models to check your plan access." : "Choose ChatGPT in the Prompt assistant menu. Refine sends your prompt and references to OpenAI and uses your plan limits or enabled credits."}</p>
        </div>
        <div className="grid content-start gap-1">
          <h3 className="text-body-medium text-text-primary">Image generation</h3>
          <p className="text-body-2-regular text-text-secondary">Your image model stays the same. Cloud image requests are billed separately by the provider. Local generation stays on your hardware.</p>
        </div>
      </div>
      {(notice || plan.error || confirm) && <p role="status" className="text-body-2-medium text-text-secondary">
        {confirm ? "Disconnecting stops active refinements and removes plan access from this Studio installation." : plan.error ? "Studio couldn’t read the local connection. Check storage permissions." : notice}
      </p>}
    </section>
  );
}
