"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { clearLibraryCache, setLibraryCacheOwner } from "./library-query-cache";

const OwnerContext = createContext<{ ownerId: string | null | undefined; revision: number }>({ ownerId: undefined, revision: 0 });
export const useLibraryOwner = () => useContext(OwnerContext);

export function LibraryQueryBoundary({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<{ ownerId: string | null | undefined; revision: number }>({ ownerId: undefined, revision: 0 });
  useEffect(() => {
    let disposed = false, epoch = 0, verified: string | null | undefined;
    let controller: AbortController | undefined;
    let expectedOwnerHint: string | null | undefined;
    const invalidate = () => {
      clearLibraryCache(); verified = undefined;
      setValue(current => ({ ownerId: undefined, revision: current.revision + 1 }));
    };
    const refresh = async () => {
      const turn = ++epoch;
      controller?.abort(); controller = new AbortController();
      try {
        const response = await fetch("/api/generation-saves", { cache: "no-store", credentials: "same-origin",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
        if (!response.ok) throw new Error("Identity unavailable.");
        const data = await response.json();
        if (disposed || turn !== epoch) return;
        const owner = typeof data.ownerId === "string" ? data.ownerId : null;
        if (expectedOwnerHint !== undefined && owner !== expectedOwnerHint) throw new Error("Session identity is still changing.");
        if (verified !== undefined && verified !== owner) clearLibraryCache();
        verified = owner; setLibraryCacheOwner(owner);
        setValue(current => current.ownerId === owner ? current : { ownerId: owner, revision: current.revision + 1 });
      } catch {
        if (disposed || turn !== epoch) return;
        clearLibraryCache(); verified = null; setLibraryCacheOwner(null);
        setValue(current => ({ ownerId: null, revision: current.revision + 1 }));
      }
    };
    void refresh();
    let unsubscribe: (() => void) | undefined;
    try {
      const result = createClient().auth.onAuthStateChange((event, session) => {
        const hint = session?.user.id ?? null;
        expectedOwnerHint = hint; // A hint may restrict access; only the server can verify it.
        if (event === "INITIAL_SESSION" && verified === undefined) return;
        if (event === "SIGNED_OUT" || hint !== verified) { invalidate(); void refresh(); }
      });
      unsubscribe = () => result.data.subscription.unsubscribe();
    } catch { /* Identity still verified by the authenticated endpoint. */ }
    window.addEventListener("focus", refresh);
    window.addEventListener("kavero:session-recovered", refresh);
    return () => { disposed = true; epoch++; controller?.abort(); unsubscribe?.(); window.removeEventListener("focus", refresh); window.removeEventListener("kavero:session-recovered", refresh); clearLibraryCache(); };
  }, []);
  return <OwnerContext.Provider value={value}>{children}</OwnerContext.Provider>;
}
