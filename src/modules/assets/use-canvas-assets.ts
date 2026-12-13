import { useCallback, useEffect, useRef, useState } from "react";
import type { CanvasAsset, CanvasAssetsResponse } from "./canvas-assets";
import { appendUniqueItems } from "@/modules/shared/list-items";

export function useCanvasAssets({ includeUsage = false, enabled = true, onError }: {
  includeUsage?: boolean; enabled?: boolean; onError?: (message: string) => void;
} = {}) {
  const [data, setData] = useState<CanvasAssetsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const epochRef = useRef(0);
  const loadingRef = useRef(false);
  const dataRef = useRef(data);
  const errorCallbackRef = useRef(onError);
  errorCallbackRef.current = onError;
  dataRef.current = data;
  const request = useCallback(async (reset: boolean) => {
    if (!reset && (loadingRef.current || !dataRef.current?.nextCursor)) return;
    const epoch = reset ? ++epochRef.current : epochRef.current;
    const initialIds = new Set(dataRef.current?.assets.map((asset) => asset.id));
    const params = new URLSearchParams();
    if (!includeUsage || !reset) params.set("usage", "0");
    if (!reset && dataRef.current?.nextCursor) params.set("cursor", dataRef.current.nextCursor);
    const url = "/api/canvas/assets" + (params.size ? "?" + params.toString() : "");
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(url, { cache: "no-store" });
      const page = await response.json().catch(() => null) as CanvasAssetsResponse | null;
      if (!response.ok || !page || !Array.isArray(page.assets)) throw new Error(page?.error ?? "Unable to load canvas assets.");
      if (epoch !== epochRef.current) return;
      setData((current) => ({
        ...page,
        usage: page.usage ?? current?.usage,
        assets: reset
          ? appendUniqueItems((current?.assets ?? []).filter((asset) => !initialIds.has(asset.id)), page.assets)
          : appendUniqueItems(current?.assets ?? [], page.assets),
      }));
    } catch (failure) {
      if (epoch === epochRef.current) {
        const message = failure instanceof Error ? failure.message : "Unable to load canvas assets.";
        setError(message); errorCallbackRef.current?.(message);
      }
    } finally {
      if (epoch === epochRef.current) { loadingRef.current = false; setLoading(false); }
    }
  }, [includeUsage]);
  const refresh = useCallback(() => request(true), [request]);
  const loadMore = useCallback(() => request(false), [request]);
  const prepend = useCallback((asset: CanvasAsset) => {
    setData((current) => ({
      ...current, assets: [asset, ...(current?.assets ?? []).filter((item) => item.id !== asset.id)],
      ...(current?.usage && !current.assets.some((item) => item.id === asset.id) ? {
        usage: { ...current.usage, assets: current.usage.assets + 1, assetBytes: current.usage.assetBytes + asset.size_bytes },
      } : {}),
    }));
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    return () => { epochRef.current++; loadingRef.current = false; };
  }, [enabled, refresh]);
  useEffect(() => {
    const uploaded = (event: Event) => {
      const asset = (event as CustomEvent<CanvasAsset>).detail;
      if (asset?.id) prepend(asset);
    };
    window.addEventListener("kavero:canvas-asset-uploaded", uploaded);
    return () => window.removeEventListener("kavero:canvas-asset-uploaded", uploaded);
  }, [prepend]);
  return { data, assets: data?.assets ?? [], loading, error, refresh, loadMore, prepend, hasMore: Boolean(data?.nextCursor) };
}
