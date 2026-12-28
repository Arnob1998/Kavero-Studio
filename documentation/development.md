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

```txt
src/app                    Next.js routes and API route entrypoints
src/modules/canvas         Canvas editor runtime
src/modules/canvas/ai      Canvas AI workflows
src/modules/generation     Standalone /generate runtime
src/modules/gallery        Generated image history and Gallery runtime
src/modules/storage        Managed and connected storage foundation
src/modules/assets         Canvas asset helpers
src/modules/editor-panels  Canvas panel UI
src/lib                    Shared auth, Supabase, Drive, provider-key, and utility code
supabase                   Schema and local foundation SQL
docker                     Local Supabase Compose support
scripts                    Setup, bootstrap, and verification helpers
```

### Architecture and save recovery

Run `pnpm run check:quality` with Node 24.11.1 and pnpm 11.5.2. It runs the dependency checks, TypeScript and focused Gallery tests used by the Windows pull request workflow. See the [generation glossary](../GLOSSARY.md) for the difference between an output and a saved Gallery image.

- Keep runtime imports acyclic. Put shared behavior in a module that routes can import. Modules, shared UI and libraries should not import from the route tree.
- Generation controls and browser stores reach server saves through the save endpoint. Server saves must work without the browser's drafts or UI. Type-only references can cross this seam.
- When retrying a save, confirm both identities and the response status before releasing retained bytes. A save retry must never request another generation.

The [dependency rules](../.dependency-cruiser.cjs) check runtime imports, including indirect paths between browser and server save code. `pnpm run check:architecture` runs with zero exceptions. Routes can import modules. Shared modules cannot import routes.

Generate, Gallery and Settings use the [storage dialog](../src/modules/storage/components/storage-dialog.tsx). The [connection module](../src/modules/storage/connection.ts) owns safe return paths and status interpretation. Generate opens authorization in a separate tab to keep the draft available. Studio checks provider availability and validates the signed-in owner and selected folder in [server actions](../src/modules/storage/storage-actions.ts).

For changes affecting save recovery, also run the following from the repository root with local Docker Compose and Playwright Chromium installed. The disposable fixtures use a fake provider and require no live account.

```sh
node scripts/verify-generation-retry.mjs sync
node scripts/verify-generation-retry.mjs queue
node scripts/verify-generation-retry.mjs download
node scripts/verify-generation-save-sql.mjs
```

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
| `pnpm run check:quality` | Run architecture, type, Gallery and storage checks. |
| `pnpm run check:storage` | Test connection decisions, provider behavior and draft preservation across Generate, Gallery and Settings. |
| `node scripts/verify-generation-retry.mjs storage` | Exercise reconnect in Chromium with a disposable local account and simulated Drive responses. Require one passing test, a preserved prompt and zero provider calls. |
| `pnpm run check:architecture` | Reject new dependency violations. |
| `pnpm run check:gallery` | Test preview compatibility, [generation recovery](../src/modules/generation/RECOVERY.md), dismissal and save retries. |
| `pnpm test` | Run Vitest. |
| `pnpm test:smoke` | Run Playwright smoke tests. |

---

[Back to documentation](README.md)
