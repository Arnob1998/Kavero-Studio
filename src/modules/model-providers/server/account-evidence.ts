import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUserProviderApiKey } from "@/lib/provider-keys";
import { getModelGatewayConfig } from "../gateway-config";
import { getCatalogModelFacts } from "../catalog";
import { matchesEvidence, type VerificationScope } from "./verification";
import type { AccountRuntime, Target } from "./operation-evidence";

export async function resolveRuntime(
  userId: string,
  target: Target,
): Promise<AccountRuntime | "gateway-env" | null> {
  const config = getModelGatewayConfig();
  if (config.status === "disabled") {
    if (getCatalogModelFacts(target.alias)?.provider !== "gemini") return null;
    const apiKey = await getUserProviderApiKey(userId, "google-gemini");
    return apiKey ? { source: "direct-gemini", userId, apiKey } : null;
  }
  if (config.status !== "configured") return null;
  const { resolveModelCredentials } = await import("./credential-routing");
  const resolution = await resolveModelCredentials({
    userId,
    modelAlias: target.alias,
    slot: target.operation === "plan" ? "chatOrchestration" : "imageGeneration",
  });
  if (!resolution.ok) return null;
  return resolution.credentialSource === "gateway-env"
    ? "gateway-env"
    : { source: "user-byok", userId, resolution };
}

export function receiptStore(owner: string, scope: VerificationScope) {
  const hash = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
  const table = () => createAdminClient().from("model_verifications");
  return {
    async status() {
      const { data, error } = await table()
        .select("receipt")
        .eq("owner_id", owner)
        .eq("scope_hash", hash)
        .maybeSingle();
      if (error) throw Error("Unable to check verification status");
      if (matchesEvidence(scope, [data?.receipt])) return "verified";
      if (data?.receipt?.attempt) {
        if (data.receipt.until > new Date(Date.now()).toISOString()) return "running";
        await this.release(data.receipt.attempt);
      }
      return "unverified";
    },
    async check() {
      return (await this.status()) === "verified";
    },
    async quote(token: string, cost: number) {
      const { error } = await table().upsert(
        {
          owner_id: owner,
          scope_hash: hash,
          confirmation: token,
          estimate_usd: cost,
          expires_at: new Date(Date.now() + 300000).toISOString(),
        },
        { onConflict: "owner_id,scope_hash" },
      );
      if (error) throw Error("Unable to issue estimate");
    },
    async consume(token: string, cost: number) {
      const { data, error } = await table()
        .update({
          confirmation: null,
          receipt: { attempt: token, until: new Date(Date.now() + 300_000).toISOString() },
        })
        .is("receipt", null)
        .eq("owner_id", owner)
        .eq("scope_hash", hash)
        .eq("confirmation", token)
        .eq("estimate_usd", cost)
        .gt("expires_at", new Date(Date.now()).toISOString())
        .select("owner_id")
        .maybeSingle();
      return !error && !!data;
    },
    async release(token: string) {
      const { error } = await table()
        .update({ receipt: null })
        .eq("owner_id", owner)
        .eq("scope_hash", hash)
        .eq("receipt->>attempt", token)
        .select("owner_id")
        .maybeSingle();
      if (error) throw Error("Unable to release verification");
    },
    async save(token: string, receipt: unknown) {
      const { data, error } = await table()
        .update({ receipt })
        .eq("receipt->>attempt", token)
        .gt("receipt->>until", new Date(Date.now()).toISOString())
        .eq("owner_id", owner)
        .eq("scope_hash", hash)
        .select("owner_id")
        .maybeSingle();
      if (!data || error) throw Error("Unable to save evidence");
    },
  };
}
