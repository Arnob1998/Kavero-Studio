# Troubleshooting

[Documentation](README.md) / Troubleshooting

Start with the failing command and its error. Remove secrets and private content before sharing logs.

| Symptom | What to check |
|---|---|
| Setup cannot reach Docker | Start Docker Desktop/Engine; verify `docker version` and `docker compose version` work. Run `pnpm setup:doctor`. |
| PowerShell blocks `pnpm.ps1` | Use `pnpm.cmd`, for example `pnpm.cmd setup:run`. |
| Browser cannot reach port 3000 | Keep the launcher terminal open; wait for the app service to print `Ready`. Inspect startup errors. |
| Port is already in use | Stop the earlier server through its original terminal. Do not terminate unrelated processes. |
| Google sign-in is missing locally | Local Docker uses email/password by default. Create a local account. |
| Hosted login redirects fail | Check Site URL, redirect allowlists, OAuth callbacks and the public origin used at build time. |
| A local model appears but cannot install | Catalog inclusion does not imply runtime support. Read compatibility and terms in Model Hub. |
| Local generation is unavailable | Check Windows/hardware support, Local enablement and that `pnpm setup:run` started the managed helper. |
| Existing Gallery files fail only on port 3001 | Host development storage is separate from the Docker volume. Use port 3000 to verify existing Docker-stored images. |
| Generation succeeds but saving fails | Check the configured destination, storage capacity and Drive connection. Keep the output and use save recovery. |
| Interrupted generation has no immediate result | Use **Check previous generation**; do not resubmit an uncertain paid request. |
| Hosted startup or writes fail after an update | Check required migrations and doctor output. See [Upgrading](upgrading.md). |
| Installer tests reject the Node version | The complete suite requires Node 24.11.1. Do not bypass the runtime verification. |

## Gather diagnostics

From the repository root:

```bash
pnpm setup:doctor
```

For a hosted/self-host configuration:

```bash
pnpm kavero doctor cloud-self-host
```

For a local Docker install, inspect service status:

```bash
docker compose --env-file .env.docker.local ps
```

Inspect the launcher terminal for the first failing service. Review logs locally before sharing them. Never post filled environment files, provider keys, cookies or authorization headers.

When filing an issue, include OS, application commit/version, deployment method, command, expected result, actual error and reproduction steps. Explain whether the problem affects local models, a hosted provider, storage, or the canvas.

---

[Back to documentation](README.md)
