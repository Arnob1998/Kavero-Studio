# Development

[Documentation](README.md) / Development

[Architecture](#architecture) - [Checks and alternative services](#checks-and-alternative-services) - [Command reference](#command-reference)

#### Windows local models with hot reload

For an existing Windows Local Docker installation, keep this running in terminal 1:

```bat
pnpm.cmd setup:run
```

Stop any earlier bare `pnpm dev` process with Ctrl+C. In terminal 2, from the same project folder, run:

```bat
pnpm.cmd dev:local
```

Open **http://127.0.0.1:3001** and sign in with your existing local account. UI/API source changes reload automatically. The Docker app remains at port 3000.

`dev:local` loads `.env.docker.local`, maps server connections to loopback, and authenticates the already-running private helper before starting Next.js. It needs no copied `.env.local`, PowerShell assignments, `node -e`, or `--env-file` Node flags. Helper credentials stay in the child server environment; they are not printed, put in browser variables, or written to env files. The command attaches only: stopping it leaves the original helper running. Keep terminal 1 open; bundled native/helper code changes still require an orderly launcher restart.

Development uploads/saves use `.kavero/dev-storage`, separate from the Docker storage volume. Auth, model records and history metadata use the same database; existing Docker-volume image files are not accessible from this host dev process. This is not an isolated database sandbox. Use port 3000 for verifying existing stored images.

Local image models do not require LiteLLM. For cloud-provider calls from the host dev server, additionally publish the gateway with `docker compose --env-file .env.docker.local -f compose.yml -f compose.dev.yml up -d litellm`; its host URL is `http://127.0.0.1:4000`.

#### Host development with separately configured services

Use this path when you want to run the Next.js dev server on your host machine while keeping LiteLLM in Docker as a local dependency.

```bash
cp .env.local.example .env.local
pnpm gateway:up
pnpm dev
```

On Windows PowerShell:

```powershell
Copy-Item .env.local.example .env.local
pnpm gateway:up
pnpm dev
```

Host development uses:

- `.env.local` for the Next.js app running on your machine
- `compose.dev.yml` to publish only LiteLLM on `127.0.0.1:4000`
- `compose.yml` for the same LiteLLM config used by Local Docker

Set these in `.env.local`:

```env
NEXT_PUBLIC_SITE_URL=http://localhost:3000
KAVERO_API_ORIGIN=http://localhost:3000
KAVERO_MODEL_GATEWAY=litellm
KAVERO_LITELLM_BASE_URL=http://127.0.0.1:4000
KAVERO_LITELLM_API_KEY=sk-change-me
LITELLM_MASTER_KEY=sk-change-me
GEMINI_API_KEY=
```

For the current local dev gateway, `KAVERO_LITELLM_API_KEY` should match `LITELLM_MASTER_KEY`. Add a real `GEMINI_API_KEY` or another provider key for live model calls.

If you use Google auth while developing on `localhost:3000`, add this redirect URL in Supabase Auth:

```txt
http://localhost:3000/auth/callback
```

Stop the dev gateway when finished:

```bash
pnpm gateway:down
```

## Architecture

Use the [glossary](../GLOSSARY.md) for terms and the decisions on [model evidence](decisions/0001-model-capabilities.md) and [Gallery removal](decisions/0002-gallery-removal.md) for trade-offs.

| User action | Start here | Focused check |
| --- | --- | --- |
| Edit or export a canvas | [Editor](../src/modules/canvas/hooks/use-canvas.ts) / [Drafts](../src/modules/canvas/state/drafts.ts) | `pnpm run check:canvas` |
| Remove a Gallery image or folder | [Removal](../src/modules/gallery/services/claim-gallery-removal.ts) | `pnpm run check:gallery` |
| Check keyboard access | [Sign-in, account menu and storage dialogs](../tests/keyboard-access.spec.ts) | `node scripts/verify-generation-retry.mjs ui` |
| Switch accounts or recover a save | [Library](../src/modules/shared/library-query-boundary.tsx) / [Recovery guide](../src/modules/generation/RECOVERY.md) | `pnpm run check:gallery` |
| Connect storage or retry a write | [Connections](../src/modules/storage/connection.ts) / [Save storage](../src/modules/generation/persistence/save-storage.ts) | `pnpm run check:storage` |
| Save a prompt template | [Contract](../src/modules/templates/prompt-template-contract.ts) / [Save](../src/modules/templates/prompt-template-save.ts) | `pnpm run check:templates` |
| Cancel or resume a sequence | [State](../src/modules/generation/sequence/state.ts) / [Runs](../src/app/api/sequence/runs/route.ts) | `pnpm run check:sequence` and `pnpm run check:capabilities` |
| Check the local renderer | [Hardware](../scripts/local-generation/hardware.mjs) / [Render verification](../scripts/local-generation/capability.mjs) | [Offline fixture](../scripts/verify-local-render.mjs) via `node scripts/verify-local-render.mjs --fixture` |
| Choose or verify a model | [Registry guide](../src/modules/model-providers/REGISTRY.md) / [Evidence](../src/modules/model-providers/server/operation-evidence.ts) | `pnpm run check:capabilities` and [deployment drill](../tests/model-deployment.spec.ts) via `node scripts/verify-generation-retry.mjs deployment` |
| Run a local model | [Worker](../scripts/local-generation/worker.mjs) / [Device check](../scripts/local-generation/capability.mjs) | `pnpm run check:capabilities` and a render on the target device |
| Save or delete concurrently | [Database checks](../scripts/check-database.mjs) | `pnpm run check:database` |

### Focused verification

Run `pnpm run check:quality` from the project root with Node 24.11.1 and pnpm 11.5.2. See [package scripts](../package.json) for the current suites and the [main](../.dependency-cruiser.cjs) and [client](../.dependency-cruiser.client.cjs) rules for import restrictions.

**Database verification is separate.** The quality command tests the database runner with simulated results. Run `pnpm run check:database` with Docker for the isolated SQL and concurrency checks. See the [CI jobs](../.github/workflows/gallery-recovery.yml).

### Browser drills

For Canvas edits, run `node scripts/verify-canvas-edit.mjs` with Playwright Chromium. The [fixture](../scripts/canvas-edit-fixture.mjs) checks undo, redo, draft reload and exported pixels. Remote sync needs separate verification.

For save recovery, use Docker Compose and Playwright Chromium with the [recovery drills](../src/modules/generation/RECOVERY.md#browser-drills). These use disposable accounts and simulated providers. Live provider access and billing need separate evidence.

## Checks and alternative services

```bash
pnpm install
cp .env.local.example .env.local
pnpm gateway:up
pnpm dev
```

`pnpm dev` runs the app on the host. If you want LiteLLM-backed AI features during host development, keep `pnpm gateway:up` running and point `.env.local` at `http://127.0.0.1:4000`.

Useful checks:

```bash
pnpm exec vitest run scripts/setup
pnpm exec vitest run src/modules/generation
pnpm exec tsc --noEmit
pnpm build
```

The full suite includes local-generation installer tests that require **Node.js 24.11.1**, matching the verified managed runtime. Use that version for a complete `pnpm test` run; the installer deliberately rejects other runtime versions. Kavero provisions that runtime automatically for local model installation.

Local Supabase helper scripts are available when you want to work outside the Docker Compose app flow:

```bash
pnpm supabase:local:start
pnpm supabase:local:bootstrap
pnpm supabase:local:smoke
```

## Command reference

| Command | Description |
|---|---|
| `pnpm run setup` | Guided setup wizard. |
| `pnpm setup:doctor` | Check Local Docker configuration. |
| `pnpm kavero doctor cloud-self-host` | Check Cloud/self-host configuration. |
| `pnpm setup:run` | Run Local Docker with `docker compose up --build`. |
| `pnpm gateway:up` | Start the LiteLLM Docker dependency for host development. |
| `pnpm gateway:down` | Stop the LiteLLM Docker dependency for host development. |
| `pnpm dev` | Start the Next.js development server. |
| `pnpm build` | Build for production. |
| `pnpm start` | Start the production server. |
| `pnpm run check:quality` | Run the [local quality checks](#focused-verification). |
| `pnpm run check:database` | Run the separate database integration checks with Docker. |
| `pnpm run check:architecture` | Check runtime imports and [queue write ownership](../scripts/check-job-writes.mjs). |
| `pnpm run check:docs` | Check local Markdown links and documented script names. |
| `pnpm test` | Run Vitest. |
| `pnpm test:smoke` | Run Playwright smoke tests. |

---

[Back to documentation](README.md)
