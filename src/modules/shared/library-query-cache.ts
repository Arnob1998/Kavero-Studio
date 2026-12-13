import { QueryClient } from "@tanstack/react-query";

export type LibraryResource = "designs" | "templates" | "prompts";
/** Only read data enters this client; never drafts, autosave mutations or generation. */
export function createLibraryQueryCache() {
  const client = new QueryClient({ defaultOptions: {
    queries: { staleTime: 60_000, gcTime: 120_000, retry: false, refetchOnWindowFocus: false,
      refetchOnReconnect: false, networkMode: "always", structuralSharing: false },
    mutations: { retry: false },
  } });
  let epoch = 0;
  const versions = new Map<string, number>();
  const prefix = (owner: string, resource: LibraryResource) => ["library", owner, resource] as const;
  return {
    client,
    read<T>(owner: string, resource: LibraryResource, parameters: readonly unknown[], read: (signal: AbortSignal) => Promise<T>) {
      const turn = epoch, scope = JSON.stringify(prefix(owner, resource)), version = versions.get(scope) ?? 0;
      return client.fetchQuery({ queryKey: [...prefix(owner, resource), ...parameters], queryFn: async ({ signal }) => {
        const result = await read(signal);
        if (signal.aborted || turn !== epoch || version !== (versions.get(scope) ?? 0)) throw new DOMException("Library read superseded.", "AbortError");
        return result;
      } }).then(result => {
        if (turn !== epoch || version !== (versions.get(scope) ?? 0)) throw new DOMException("Library read superseded.", "AbortError");
        return result;
      });
    },
    invalidate(owner: string, resource: LibraryResource) {
      const queryKey = prefix(owner, resource), scope = JSON.stringify(queryKey);
      versions.set(scope, (versions.get(scope) ?? 0) + 1);
      // No eager refetch: existing UI applies its confirmed mutation, next read gets fresh pages.
      void client.cancelQueries({ queryKey });
      client.removeQueries({ queryKey });
    },
    clear() {
      epoch++; versions.clear();
      void client.cancelQueries(); client.clear();
    },
  };
}
let verifiedOwner: string | null | undefined;
let browserCache: ReturnType<typeof createLibraryQueryCache> | undefined;
function cache() { return browserCache ??= createLibraryQueryCache(); }
export function readLibrary<T>(owner: string | undefined, resource: LibraryResource, parameters: readonly unknown[], read: (signal?: AbortSignal) => Promise<T>) {
  // Never share an unauthenticated or server-process cache between requests.
  if (!owner || owner !== verifiedOwner || typeof window === "undefined") return read();
  return cache().read(owner, resource, parameters, read).then(result => {
    if (verifiedOwner !== owner) throw new DOMException("Library account changed.", "AbortError");
    return result;
  });
}
export function invalidateLibrary(owner: string | undefined, resource: LibraryResource) {
  if (owner) browserCache?.invalidate(owner, resource);
}
export function clearLibraryCache() { verifiedOwner = undefined; browserCache?.clear(); }
export function setLibraryCacheOwner(owner: string | null) {
  if (verifiedOwner !== undefined && verifiedOwner !== owner) browserCache?.clear();
  verifiedOwner = owner;
}

export function isLibraryOwner(owner: string) { return verifiedOwner === owner; }
