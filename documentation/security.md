# Security and operations

[Documentation](README.md) / Security and operations

## Deployment boundaries

The local setup is a development/personal-use starting point. Before public access, configure HTTPS, registration policy, upstream request limits, timeouts and access to internal services. Keep databases, local helpers and the model gateway off the public network unless explicitly protected for that deployment.

Never expose service-role keys, provider credentials or gateway secrets through `NEXT_PUBLIC_*` variables or logs. Treat example environment files as templates. Public environment values are included at build time; rebuild after changing them.

## Backups and multi-user hosting

Before upgrading, back up the database and managed objects together. Managed reads and
deletions require both the object key and any stored path to start with
`users/<owner-id>/` or the legacy `<owner-id>/`. If older objects lack an owner
prefix, verify ownership and migrate the object and its stored references together
before rollout. The app leaves unrecognized files in place. Google Drive continues
to use the connected account's permissions.

For a single server, set these optional values in the deployment environment and
restart the app. Blank values leave the extra limits off.

- `KAVERO_GENERATE_REQUESTS_PER_MINUTE` counts authenticated requests to
  `POST /api/generate` per account, including failed attempts. The window starts
  with the first request. Saving and recovery remain available. Counters reset on
  restart and are independent in each process. Use shared gateway limits for
  multiple replicas and other endpoints.
- `KAVERO_MANAGED_READ_MAX_BYTES` caps each managed object read through storage
  dispatch. A smaller feature-specific limit takes precedence. Check existing file
  sizes before setting this value. Prompt references have a 7 MiB cap on both
  managed storage and Drive.
- For storage capacity, configure volume or storage-provider quotas and alerts.
  A read limit does not cap disk usage. Reserve capacity for pending saves.
- Set `KAVERO_MODEL_GATEWAY_CREDENTIAL_MODE=user-required` for a BYOK gateway
  and review direct provider configuration separately. Use the existing
  `KAVERO_GENERATION_CONCURRENCY` setting to limit active standalone provider calls per Node process.

Use HTTPS, private storage, restricted registration, and private API caching rules.
Test sign-in, Drive reconnection, saving, interrupted generation recovery and
restoring a backup with separate test accounts before opening registration.

## Operational checks

Monitor database/object capacity, provider usage, failed saves and server errors. Take backups on a schedule suited to the data you can afford to lose, and rehearse restoration. Keep recovery data until users have saved/exported their outputs. Do not use destructive Docker volume cleanup as routine maintenance.

For multi-replica deployments, process-local counters and semaphores are not global limits. Configure shared ingress/provider controls and review gateway retry policies. See [Configuration](configuration.md) for scope and cancellation limits.

## Reporting a security concern

Do not include credentials, private user data or an exploit against a live deployment in a public issue. Use the repository's private vulnerability reporting option if available; otherwise ask the maintainer for a private contact without disclosing sensitive details publicly.

---

[Back to documentation](README.md)
