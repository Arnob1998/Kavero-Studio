# Model registry and verification

Open **Settings → Models → Model registry**. A name is enough to register a model. Optional declarations belong to the signed-in account. Registration never invokes a provider, installs a package or grants a capability. The settings API accepts up to 50 distinct names. Saving the list replaces the account's previous list, so refresh before editing in another tab.

## How to check a model

Select a connected model in Settings. Open the registry, choose the operation and match the intended image size, aspect ratio, output count and reference formats. For two references enter `png,jpeg` in the order they will be used. The check sends generated test images. Customer images stay out of the probe.

- **Check availability and cost** looks for matching evidence. A personal connection with no matching evidence gets a five-minute estimate. Cancel to make no provider request.
- **Confirm and run check** authorizes the displayed profile and estimated total. Actual charges may vary. A batch makes up to one request per output. A failed check can still be billable. Check status again before retrying an interrupted request.
- Managed connections use operator-issued evidence. Only an operator can run a managed check. A blocked operation returns HTTP 409 with `verification-required`. Existing accounts need evidence too.

## Server configuration

Apply `supabase/migrations/202612270002_model_verifications.sql` for an existing installation. Fresh schema and both bootstrap scripts include it. Only the service role can access the receipt table. It stores a scoped identifier, the current quote and the validated receipt. No raw key, user image or provider response is stored there.

Set `KAVERO_MODEL_DEPLOYMENTS` on the server and any separate workers. Each selected alias needs an immutable revision and a deployment identifier. Personal probes also need a positive operator estimate in USD per request. The following numbers illustrate the format. Replace them using current provider prices, including the size and input costs of profiles you offer.

```json
{
  "kavero-image-generation-default": {"revision":"pinned-image-revision","deployment":"image-config-7","estimateUSD":0.10},
  "kavero-chat-orchestration-default": {"revision":"pinned-planner-revision","deployment":"planner-config-3","estimateUSD":0.02}
}
```

Use fixed alias mappings with fallback routing disabled. Update the deployment identifier when routing, runtime or provider configuration changes. An upstream change hidden behind the same alias and unchanged pins cannot be detected reliably. Personal evidence also depends on account, connection type and credential fingerprint. Rotating the key or changing the Azure deployment requires a new check. No environment variable is needed for personal receipts.

## Managed CLI

In a terminal with the same gateway configuration and server-only pins as the app, run

```text
pnpm verify:model <alias> <operation> <estimated-total-USD> [size] [ratio] [count] [formats] [background]
```

Use `default` for the catalog size and `auto` for the ratio when appropriate. The CLI takes the total for all requests. It displays the profile and maximum request count before asking you to type `VERIFY`. Cancellation and noninteractive runs send no provider traffic. Examples with illustrative estimates follow.

```sh
pnpm verify:model kavero-chat-orchestration-default plan 0.02
pnpm verify:model kavero-image-generation-default text-to-image 0.10 1K auto 1 png
pnpm verify:model kavero-image-generation-default canvas 0.40 1K 16:9 4
pnpm verify:model kavero-chat-orchestration-default segment-plan 0.02 default auto 1 png
pnpm verify:model kavero-image-generation-default auto-segment 0.10 1K auto 1 png
```

Combine the successful JSON receipt arrays into a single array in `KAVERO_MODEL_EVIDENCE`. Keep it operator-controlled. Restart the web app and workers with matching configuration. Remove superseded receipts, including after an inconclusive recheck. Managed receipts rely on trusted server configuration. They carry no independent provider signature.

## What a pass demonstrates

| Operation | Evidence required |
| --- | --- |
| `plan` | Schema-valid two-frame plan. Image-assisted plans must also identify randomized colors in order. |
| `text-to-image`, `canvas` | Each variant returns one decoded, varied image with the requested dimensions or aspect and resolution range. OpenAI and Azure background checks inspect alpha. |
| Reference editing | The render preserves the hidden colors in every generated panel while replacing a black stripe. Returning the input unchanged fails. |
| `canvas-white`, `canvas-black`, `canvas-auto` | A distinct subject and a flat border of the requested color for Canvas background removal. |
| `segment-plan`, `auto-segment` | Separate checks for identifying the target and isolating it in place while removing surrounding content. Both need one reference. |

Sequence approval and start also require a checked default single-image renderer. Generate checks the actual frame settings and checks queued work again at execution. The tests cover up to four PNG, JPEG or WebP inputs in order, subject to model limits. Image editing requires a compatible adapter. Cutout checks with references, unobservable reasoning or non-default quality effects, and untested formats remain blocked. A successful probe establishes the checked properties only. It cannot establish aesthetic quality, general prompt adherence or a maximum context window.

## Local models and maintenance

The Hugging Face inspector reports metadata without executing supplied code. Only pinned, compatible packages can reach worker startup. A cache miss requires a bounded 512 × 512 render. The PNG must decode and contain varying color. SQLite stores the digest with the package, device, driver, backend, Node version and probe version. A lease serializes setup checks. The prompt cap counts UTF-16 code units. Input and output token limits remain unknown.

Start with `registry.ts` for facts, `server/operation-evidence.ts` for matching, `server/account-evidence.ts` for account receipts and `../generation/services/managed-probe.ts` for controlled invocations. Run `pnpm run check:capabilities`, `pnpm run check:quality` and `node scripts/verify-generation-save-sql.mjs`. The disposable browser drill uses a separate local gateway probe before counting generation traffic. No fixture verifies a live provider, real GPU or billing.

## Concurrent personal checks

A confirmation is valid for five minutes. The latest quote replaces earlier quotes for the same account and verification scope. After capacity becomes available, one database update checks the token, price, expiry and empty receipt before claiming the check. The pending receipt reserves that scope for five minutes and grants no generation capability. Only the matching unexpired attempt can publish evidence.

After failure or expiry, request a fresh quote and confirm it explicitly. A late response cannot replace another attempt. An upstream request may still run or incur charges after a local timeout. Keep application clocks synchronized.

Run `pnpm run check:model-races` with Docker available to test the receipt store against disposable PostgreSQL and PostgREST instances. This is separate from the fast quality checks and makes no provider requests.
