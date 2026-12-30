"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  LockKeyhole,
  Server,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/base/buttons/button";
import { RiRefreshLine, RiSaveLine } from "@remixicon/react";
import { cx } from "@/utils/cx";
import { useModelProviderSettings, type BrowserAvailableModelCatalogEntry, type BrowserModelProviderSettings } from "@/modules/model-providers/browser-settings";
import {
  ProviderKeyManager,
  type BrowserProviderKeyCatalogEntry,
  type ProviderKeyMetadata,
} from "./provider-key-manager";

type BrowserModelCatalogEntry = BrowserAvailableModelCatalogEntry;

type GatewayStatus = {
  status: "disabled" | "configured" | "error";
  gateway: "litellm" | null;
  configured: boolean;
  issues: Array<{ code: string; message: string }>;
};

type ConnectivityResult = GatewayStatus & {
  checkedAt: string;
  checkedBy: "configuration" | "model-info" | "model-list";
};

type StatusTone = "idle" | "checking" | "passed" | "failed";

export function ProviderSettingsPanel({ renderConnection }: {
  renderConnection?: (settings: BrowserModelProviderSettings) => React.ReactNode;
} = {}) {
  const modelSettings = useModelProviderSettings();
  const settings = modelSettings.settings;
  const [providerCatalog, setProviderCatalog] = useState<BrowserProviderKeyCatalogEntry[]>([]);
  const [savedProviderKeys, setSavedProviderKeys] = useState<ProviderKeyMetadata[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [chatDraft, setChatDraft] = useState<string>();
  const [imageDraft, setImageDraft] = useState<string>();
  const chatAlias = chatDraft ?? settings?.selected.chatOrchestrationModelAlias ?? "";
  const imageAlias = imageDraft ?? settings?.selected.imageGenerationModelAlias ?? "";
  const [modelSaveStatus, setModelSaveStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [connectivity, setConnectivity] = useState<ConnectivityResult | null>(null);
  const [connectivityStatus, setConnectivityStatus] = useState<"idle" | "checking" | "checked" | "failed">("idle");

  const chatModels = useMemo(
    () => settings?.catalog.filter((entry) => entry.capabilities.slots.includes("chatOrchestration")) ?? [],
    [settings],
  );
  const imageModels = useMemo(
    () => settings?.catalog.filter((entry) => entry.capabilities.slots.includes("imageGeneration")) ?? [],
    [settings],
  );
  const providerStates = useMemo(() => Object.fromEntries(providerCatalog.map((provider) => {
    const saved = savedProviderKeys.find((key) => key.provider_id === provider.id);
    const providerModels = settings?.catalog.filter((model) => model.providerKeyId === provider.id) ?? [];
    const managed = providerModels.some((model) => model.availability.source === "admin-environment");
    const label = saved?.status === "disabled"
      ? "Disabled"
      : saved?.status === "active"
        ? provider.checkMode === "validation-only" ? "Configured" : "Active"
        : managed ? "Managed by admin" : "Setup required";
    return [provider.id, label];
  })), [providerCatalog, savedProviderKeys, settings]);

  useEffect(() => {
    let isMounted = true;

    async function loadSettings() {
      try {
        const providerKeyResponse = await fetch("/api/provider-keys");

        if (providerKeyResponse.ok) {
          const payload = (await providerKeyResponse.json()) as {
            providerKeys?: ProviderKeyMetadata[];
            providers?: BrowserProviderKeyCatalogEntry[];
          };
          if (isMounted) {
            setSavedProviderKeys(payload.providerKeys ?? []);
            setProviderCatalog(payload.providers ?? []);
          }
        } else if (isMounted) {
          setLoadFailed(true);
        }

      } catch {
        if (isMounted) setLoadFailed(true);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    void loadSettings();

    return () => {
      isMounted = false;
    };
  }, []);

  async function saveModelSettings() {
    if (!settings || !chatAlias || !imageAlias || modelSaveStatus === "saving") return;
    setModelSaveStatus("saving");
    try {
      const result = await modelSettings.saveSelection({
        ...(chatAlias !== settings.selected.chatOrchestrationModelAlias && { chatOrchestrationModelAlias: chatAlias }),
        ...(imageAlias !== settings.selected.imageGenerationModelAlias && { imageGenerationModelAlias: imageAlias }),
      });
      if (!result.ok) {
        setModelSaveStatus("failed");
        return;
      }
      setChatDraft(undefined);
      setImageDraft(undefined);
      setModelSaveStatus("saved");
    } catch {
      setModelSaveStatus("failed");
    }
  }

  async function checkGatewayConnectivity() {
    setConnectivityStatus("checking");
    setConnectivity(null);
    try {
      const response = await fetch("/api/model-providers/connectivity", { method: "POST" });
      if (!response.ok) throw new Error();
      const payload: ConnectivityResult = await response.json();
      if (payload.status !== "configured" && payload.status !== "disabled") throw new Error();
      setConnectivity(payload);
      setConnectivityStatus("checked");
    } catch {
      setConnectivityStatus("failed");
    }
  }

  const gateway = connectivity ?? settings?.gateway ?? null;
  const hasModelChanges =
    settings &&
    (chatAlias !== settings.selected.chatOrchestrationModelAlias ||
      imageAlias !== settings.selected.imageGenerationModelAlias);

  return (
    <section className="grid min-w-0 gap-5" aria-busy={isLoading || modelSettings.loading}>
      {settings && renderConnection?.(settings)}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="text-title-3-semibold text-text-primary">API providers</h2>
          <p className="text-body-2-regular text-text-secondary">Connect credentials and choose your default models.</p>
        </div>
        <GatewayBadge gateway={gateway} loading={isLoading || modelSettings.loading} />
      </div>

      {loadFailed || modelSettings.error ? (
        <StatusLine status="failed" message="Settings could not be loaded. Refresh and try again." />
      ) : null}

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
        <div className="grid min-w-0 gap-4">
          <ProviderKeyManager
            providers={providerCatalog}
            savedKeys={savedProviderKeys}
            loading={isLoading}
            providerStates={providerStates}
            onSaved={(providerKey) => {
              setSavedProviderKeys((current) => [
                providerKey,
                ...current.filter((key) => key.provider_id !== providerKey.provider_id),
              ]);
              void modelSettings.refresh();
            }}
          />

          <PanelBlock icon={Server} title="Gateway status">
            <div className="grid gap-3">
              <StatusLine
                status={connectivityStatus === "checking" ? "checking"
                  : connectivityStatus === "failed" || gateway?.status === "error" ? "failed"
                  : connectivity?.status === "configured" ? "passed" : "idle"}
                message={connectivityStatus === "failed" ? "Could not check the gateway. Try again."
                  : connectivityStatus === "checking" ? "Checking gateway connectivity…"
                  : connectivity?.status === "configured" ? "Gateway is reachable." : gatewayMessage(gateway)}
              />
              <Button
                variant="secondary" leadingIcon={RiRefreshLine}
                disabled={isLoading || connectivityStatus === "checking"}
                onClick={() => void checkGatewayConnectivity()}
              >
                {connectivityStatus === "checking" ? "Checking" : "Check connectivity"}
              </Button>
            </div>
          </PanelBlock>
        </div>

        <PanelBlock icon={ShieldCheck} title="Default models">
          <div className="grid gap-4">
            <ModelSelector
              label="Orchestration/chat model"
              value={chatAlias}
              models={chatModels}
              disabled={isLoading || modelSettings.loading || !settings || modelSaveStatus === "saving"}
              onChange={(value) => {
                setChatDraft(value === settings?.selected.chatOrchestrationModelAlias ? undefined : value);
                setModelSaveStatus("idle");
              }}
            />
            <ModelCredentialAdvisory
              model={chatModels.find((model) => model.modelAlias === chatAlias)}
              credentialMode={settings?.credentialMode ?? "env-or-user"}
              savedProviderKeys={savedProviderKeys}
            />
            <ModelSelector
              label="Image-generation model"
              value={imageAlias}
              models={imageModels}
              disabled={isLoading || modelSettings.loading || !settings || modelSaveStatus === "saving"}
              onChange={(value) => {
                setImageDraft(value === settings?.selected.imageGenerationModelAlias ? undefined : value);
                setModelSaveStatus("idle");
              }}
            />
            <ModelCredentialAdvisory
              model={imageModels.find((model) => model.modelAlias === imageAlias)}
              credentialMode={settings?.credentialMode ?? "env-or-user"}
              savedProviderKeys={savedProviderKeys}
            />

            <div className="grid gap-2">
              <div className="flex flex-col gap-2 border-t border-border-button-default pt-3 sm:flex-row sm:items-center sm:justify-between">
                <StatusText status={modelSaveStatus} hasChanges={Boolean(hasModelChanges)} />
                <Button
                  leadingIcon={RiSaveLine}
                  disabled={isLoading || !settings || !hasModelChanges || modelSaveStatus === "saving"}
                  onClick={() => void saveModelSettings()}
                >
                  {modelSaveStatus === "saving" ? "Saving" : "Save models"}
                </Button>
              </div>
            </div>
          </div>
        </PanelBlock>
      </div>
    </section>
  );
}

function PanelBlock({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Server;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-3xl border border-border-button-default bg-background-primary-default p-5">
      <div className="mb-4 flex items-center gap-2 text-headline-medium text-text-primary">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-background-secondary-default text-text-secondary">
          <Icon size={16} />
        </span>
        {title}
      </div>
      {children}
    </section>
  );
}

function ModelSelector({
  label,
  value,
  models,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  models: BrowserModelCatalogEntry[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const selected = models.find((model) => model.modelAlias === value);

  return (
    <label className="grid min-w-0 gap-2">
      <span className="text-body-medium text-text-primary">{label}</span>
      <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border-button-default bg-background-secondary-default px-3 focus-within:ring-2 focus-within:ring-border-focus-ring">
        {selected && <img src={selected.providerLogoPath} alt="" className="size-6 shrink-0 rounded-md object-contain" />}
        <select
          className="h-12 w-full min-w-0 truncate bg-background-secondary-default text-body-2-medium text-text-primary outline-none"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {!selected && <option value={value} disabled>Choose a replacement model</option>}
          {models.map((model) => (
            <option key={model.modelAlias} value={model.modelAlias} disabled={!model.availability.active}>
              {model.providerLabel} - {model.displayLabel}{model.availability.active ? "" : " (Setup required)"}
            </option>
          ))}
        </select>
      </div>
      {selected && !selected.availability.active ? (
        <span className="inline-flex items-center gap-1.5 text-caption-1-regular text-text-secondary">
          <LockKeyhole size={12} /> {selected.availability.message ?? "Set up this provider before selecting the model."}
        </span>
      ) : null}
    </label>
  );
}

function ModelCredentialAdvisory({
  model,
  credentialMode,
  savedProviderKeys,
}: {
  model?: BrowserModelCatalogEntry;
  credentialMode: "env-or-user" | "user-required" | "env-only";
  savedProviderKeys: ProviderKeyMetadata[];
}) {
  if (!model) return null;

  const savedKey = model.providerKeyId
    ? savedProviderKeys.find(
        (key) => key.provider_id === model.providerKeyId && key.status === "active",
      )
    : null;
  const keyState = model.providerKeyId
    ? savedKey ? `Saved ${savedKey.key_hint ?? "Configured"}` : "No saved provider key"
    : "Settings BYOK is not supported for this provider";
  const message =
    credentialMode === "env-only"
      ? "Settings keys remain saved, but gateway runtime uses administrator/environment credentials."
      : credentialMode === "user-required"
        ? model.providerKeyId
          ? savedKey
            ? "The saved provider key will be used for required-key mode."
            : `This selected model requires a saved ${model.providerLabel} key before it can run.`
          : "This provider cannot satisfy required-key mode through Settings."
        : model.providerKeyId
          ? "A saved user key is used when available; otherwise gateway environment credentials are used."
          : "This model uses gateway environment configuration because it has no Settings provider-key mapping.";

  return (
    <div className="-mt-2 rounded-lg border border-border-button-default bg-background-secondary-default px-3 py-2 text-caption-1-regular text-text-secondary">
      <span className={model.availability.active ? "text-accent-500" : "text-text-secondary"}>
        {model.availability.active ? "Ready to use." : "Unavailable."}
      </span>{" "}
      <span className="text-text-secondary">{model.providerLabel}: {keyState}.</span>{" "}{message}
    </div>
  );
}

function GatewayBadge({ gateway, loading }: { gateway: GatewayStatus | null; loading: boolean }) {
  const label = loading
    ? "Loading"
    : gateway?.status === "configured"
      ? "Gateway configured"
      : gateway?.status === "error"
        ? "Gateway needs setup"
        : "Gateway disabled";

  return (
    <span
      className={cx(
        "inline-flex h-8 w-fit items-center gap-2 rounded-lg border px-3 text-caption-1-semibold",
        gateway?.status === "configured"
          ? "border-accent-500/30 bg-accent-500/10 text-text-primary"
          : gateway?.status === "error"
            ? "border-border-error-default bg-background-secondary-default text-text-error-primary"
            : "border-border-button-default bg-background-secondary-default text-text-secondary",
      )}
    >
      {gateway?.status === "configured" ? <CheckCircle2 size={14} /> : <Server size={14} />}
      {label}
    </span>
  );
}

function StatusLine({ status, message }: { status: StatusTone; message: string }) {
  const statusClassName =
    status === "passed"
      ? "border-accent-500/30 bg-accent-500/10 text-text-primary"
      : status === "failed"
        ? "border-border-error-default bg-background-secondary-default text-text-error-primary"
        : status === "checking"
          ? "border-border-button-default bg-background-secondary-default text-text-primary"
          : "border-border-button-default bg-background-secondary-default text-text-secondary";

  return (
    <div role="status" className={cx("flex min-h-10 items-center gap-3 rounded-lg border px-3 text-body-2-medium", statusClassName)}>
      {status === "passed" ? (
        <CheckCircle2 size={15} className="shrink-0 text-accent-500" />
      ) : status === "failed" ? (
        <XCircle size={15} className="shrink-0 text-text-error-primary" />
      ) : status === "checking" ? (
        <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-border-button-default border-t-border-focus-ring" />
      ) : (
        <LockKeyhole size={15} className="shrink-0 text-text-secondary" />
      )}
      <span>{message}</span>
    </div>
  );
}

function StatusText({
  status,
  hasChanges,
}: {
  status: "idle" | "saving" | "saved" | "failed";
  hasChanges: boolean;
}) {
  const text =
    status === "saving"
      ? "Saving model settings."
      : status === "saved"
        ? "Model settings saved."
        : status === "failed"
          ? "Could not save model settings."
          : hasChanges
            ? "Unsaved model changes."
            : "Model settings saved.";

  return <p role="status" className="m-0 text-caption-1-medium text-text-secondary">{text}</p>;
}

function gatewayMessage(gateway: GatewayStatus | null) {
  if (!gateway) return "Loading gateway status.";
  if (gateway.status === "configured") return "Gateway configured. Check connectivity to verify access.";
  if (gateway.status === "error") return gateway.issues[0]?.message ?? "Gateway needs setup.";
  return "Gateway is disabled. Direct Gemini runtime remains available.";
}
