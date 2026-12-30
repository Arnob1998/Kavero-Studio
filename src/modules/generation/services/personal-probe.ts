import { randomUUID } from "node:crypto";
import { receiptStore, resolveRuntime } from "@/modules/model-providers/server/account-evidence";
import { hasEvidence, probeScope } from "@/modules/model-providers/server/operation-evidence";
import { probeInput, verificationTarget } from "@/modules/model-providers/server/probe-input";
import { probeManaged } from "./managed-probe";

type Run = (work: (signal?: AbortSignal) => Promise<Response>) => Promise<Response>;

export async function personalProbe(owner: string, body: unknown, run: Run = (work) => work()) {
  const fail = (error: string, status = 409) => Response.json({ error }, { status });
  const parsed = probeInput.safeParse(body);
  if (!parsed.success) return fail("Invalid verification settings.", 400);
  const target = verificationTarget(parsed.data);
  const { confirmation, alias } = parsed.data;
  try {
    const runtime = await resolveRuntime(owner, target);
    if (!runtime) return fail("Connect the selected model first.");
    if (runtime === "gateway-env")
      return hasEvidence(target)
        ? Response.json({ verified: true })
        : fail("Ask the operator to verify this managed connection.");
    const scope = probeScope(target, runtime);
    if (!scope) return fail("No compatible check for this model and settings. Check its deployment pin.");
    const store = receiptStore(owner, scope);
    const count = target.operation === "plan" ? 1 : target.settings.count;
    const unit = JSON.parse(process.env.KAVERO_MODEL_DEPLOYMENTS ?? "{}")[alias]?.estimateUSD;
    const estimateUSD = Number((unit * count).toPrecision(8));
    if (!confirmation) {
      const status = await store.status();
      if (status === "verified") return Response.json({ verified: true });
      if (status === "running")
        return fail("A verification check is already in progress for these settings.");
    }
    if (typeof unit !== "number" || !Number.isFinite(estimateUSD) || estimateUSD <= 0) {
      return fail("An operator estimate is required before running this check.");
    }
    if (!confirmation) {
      const token = randomUUID();
      await store.quote(token, estimateUSD);
      return Response.json(
        { alias, estimateUSD, count, confirmation: token },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    return await run(async (signal) => {
      if (!(await store.consume(confirmation, estimateUSD)))
        return fail("Confirmation expired or changed. Request a new estimate.");
      try {
        const receipt = await probeManaged(target, estimateUSD, async () => true, runtime, signal);
        await store.save(confirmation, receipt);
        return Response.json({ verified: true });
      } catch (error) {
        await store.release(confirmation);
        throw error;
      }
    });
  } catch {
    return fail(
      "Verification could not be completed. Check the connection and receipt storage before retrying. A submitted request may be billable.",
      502,
    );
  }
}
