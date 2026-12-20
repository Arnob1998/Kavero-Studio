# Getting started

[Documentation](README.md) / Getting started

[Before you begin](#before-you-begin) - [Install](#install) - [Confirm your installation](#confirm-your-installation) - [Start, stop and preserve your work](#start-stop-and-preserve-your-work) - [Next steps](#next-steps)

Run Kavero on your own machine with the guided Local Docker setup. This starts the app, authentication, database, storage and model gateway together.

## Before you begin

Install Git, Node.js 22+ (Node 24.11.1 is required for the complete contributor test suite), pnpm 11.5.2, and Docker with Compose. Start Docker before setup. Local GPU generation has additional [hardware requirements](local-models.md); it is optional.

## Install

```bash
git clone https://github.com/Arnob1998/Kavero-Studio.git
cd Kavero-Studio
pnpm install
pnpm run setup
```

Choose **Local Docker**. Select an API provider, supported local model, or **Set up models later**. The wizard creates `.env.docker.local` and protects existing secrets. Use `pnpm run setup` explicitly: `pnpm setup` is pnpm's own installation command.

If you did not ask the wizard to start the app:

```bash
pnpm setup:run
```

Wait for the app service to print `Ready`, then open **http://127.0.0.1:3000**. Create an email/password account. Google login and Drive are not required for the default local setup. Keep the terminal open while using Kavero.

## Confirm your installation

- Sign in and open Dashboard.
- Open Canvas and create a design.
- Configure a provider or follow [local model setup](local-models.md) before generating images.
- Save a generated result, reopen Gallery and confirm that it is available.

For the creative workflow, continue to [Using Kavero](using-kavero.md).

## Start, stop and preserve your work

Recommended for trying Kavero with the full local stack.

After completing the first-time setup above, subsequent launches only need:

```bash
pnpm setup:run
```

Leave the terminal open and visit [http://127.0.0.1:3000](http://127.0.0.1:3000) once the app prints `Ready`. Stop the attached stack with **Ctrl+C**. Accounts and files persist in Docker volumes across normal restarts.

If startup fails, run this from the Kavero project folder and check the reported failures:

```bash
pnpm setup:doctor
```

On Windows PowerShell, if execution policy blocks `pnpm.ps1`, use `pnpm.cmd` instead, for example `pnpm.cmd setup:run`. If you need help, include the failing command and its error text; keep `.env` values and secrets private.

Local Docker runs:

- Kavero app
- LiteLLM gateway, internal to the Docker network
- Supabase Auth
- Postgres
- PostgREST
- Supabase Storage
- Supabase bootstrap checks
- Local managed file storage through a Docker volume

Local Docker uses email/password sign-in and this storage contract:

```env
KAVERO_DEPLOYMENT_PROFILE=local-first
KAVERO_AUTH_MODE=password
KAVERO_STORAGE_PROVIDER=kavero-managed
KAVERO_MANAGED_STORAGE_BACKEND=local-filesystem
KAVERO_LOCAL_STORAGE_ROOT=/data/kavero-storage
```

`/data/kavero-storage` is a container path backed by the `kavero-local-storage` Docker volume.

Manual Docker command (app and backend services only):

```bash
docker compose --env-file .env.docker.local up --build
```

Use `pnpm setup:run` for the full supported Windows Local image-generation setup: it also starts Kavero's managed host helper and connects it to the Docker app. The manual Compose command does not perform that host setup.

The LiteLLM service is not published to the host by default. Kavero receives only server-side gateway envs inside the Docker network.

`pnpm run setup` generates the local LiteLLM secrets and can collect optional server-side Gemini, OpenAI, Groq, and Ollama values for the gateway. Normal setup does not require editing `docker/litellm/config.yaml`.

## Next steps

- [Troubleshooting](troubleshooting.md) if setup or startup fails.
- [Local models](local-models.md) for GPU requirements and model setup.
- [Self-hosting](self-hosting.md) for a hosted installation.
- [Upgrading](upgrading.md) before updating an existing installation.

---

[Back to documentation](README.md)
