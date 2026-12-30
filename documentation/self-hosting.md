# Self-hosting

[Documentation](README.md) / Self-hosting

This guide is for operators deploying Studio with their own services. The default Local Docker configuration is intended for local use; public deployment requires separate authentication, storage and network configuration.

## Deployment sequence

1. Provision Supabase-compatible Auth, Postgres and Storage, and choose your public HTTPS origin.
2. For a new database, review [the schema](../supabase/schema.sql) and the ordered [migrations](../supabase/migrations). For an existing database, follow [Upgrading](upgrading.md). A Next.js build does not apply SQL.
3. Configure authentication and the selected storage backend.
4. Run the setup/doctor commands below and resolve reported failures.
5. Set production public environment values before building, then deploy.
6. Complete the acceptance checks below before opening registration.

## Application configuration

Use this path when you already have a Supabase project or a hosted Supabase-compatible stack.

```bash
pnpm run setup
pnpm kavero doctor cloud-self-host
pnpm build
pnpm start
```

Minimum env shape:

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_SITE_URL=
KAVERO_DEPLOYMENT_PROFILE=cloud
KAVERO_AUTH_MODE=google
```

Optional provider-owned storage:

```env
GOOGLE_DRIVE_CLIENT_ID=
GOOGLE_DRIVE_CLIENT_SECRET=
```

Optional Kavero-managed storage:

```env
KAVERO_STORAGE_PROVIDER=kavero-managed
KAVERO_MANAGED_STORAGE_BACKEND=supabase-storage
```

Optional hosted LiteLLM gateway:

```env
KAVERO_MODEL_GATEWAY=litellm
KAVERO_LITELLM_BASE_URL=
KAVERO_LITELLM_API_KEY=
KAVERO_LITELLM_ROUTING_SECRET=
```

Keep LiteLLM credentials, the routing secret, upstream provider keys, and internal gateway URLs server-only. A hosted external LiteLLM service must run the matching Kavero custom-auth hook with the same routing secret and pinned LiteLLM contract; an unmodified LiteLLM endpoint is not supported for dynamic client routing.

Azure OpenAI orchestration and image generation use independent logical configurations. Orchestration uses the `AZURE_API_*` record; Azure GPT Image 2 uses the `AZURE_IMAGE_*` record. The same resource URL and key may be entered explicitly in both records, but values are never copied or inferred between them. See [Azure OpenAI setup](configuration.md#azure-openai).

OpenAI orchestration offers stable Kavero aliases for `gpt-5.6`, `gpt-5.6-sol`, `gpt-5.6-terra`, and `gpt-5.6-luna`.

## Authentication and storage

For Google login, enable the provider in Supabase, configure the login OAuth client with the callback Supabase supplies, and allow your app's `/auth/callback` URL in Supabase redirect settings. Set the Supabase Site URL to your public app origin.

For email registration and password recovery, enable the email provider and configure production SMTP delivery. See [Authentication and email recovery](authentication.md) for login modes, templates, redirects and acceptance checks.

Drive is a separate connection: enable Drive API and register `https://YOUR_DOMAIN/api/google-drive/callback` on its OAuth client. Users connect through **Settings > Storage > Connect Drive**. Check Google's current consent/publishing requirements before public use.

Use private buckets for managed Supabase storage. Verify the bucket names used by your selected features and provision them through your database/storage deployment; do not assume every bucket exists after applying the base schema. Local filesystem storage requires a persistent writable absolute directory and is intended for a single node.

## Generate and Canvas

**Open in Canvas** links a saved Gallery image to a design on the same installation. The original must remain accessible through its storage provider. Unsaved images use a separate Canvas upload and consume additional storage. Downloading the result works independently of Canvas.

- Local Docker uses the `local-first` profile with managed filesystem storage. Persist `/data/kavero-storage` across container replacements. Canvas requires a signed-in user and works without Google Drive in this configuration.
- For a self-hosted `cloud` deployment, set `KAVERO_STORAGE_PROVIDER=kavero-managed` and configure the backend above to use Generate, Gallery and Canvas without Drive. Without this setting the cloud profile uses Google Drive. Changing the provider affects new writes. Existing Drive files still require their original connection.

## Production acceptance

- Verify login/logout and redirects on the real HTTPS origin.
- Use two accounts to verify private designs, prompts and files remain isolated.
- Generate, save, reopen, export and exercise interrupted-save recovery.
- Open a generated image in Canvas, reload the design and verify that its image layer still loads after a restart.
- For Drive, test disconnect/reconnect and revoked authorization.
- Confirm a user without provider credentials cannot consume operator credentials when your deployment promises BYOK-only access.
- Verify database and object backups can be restored together.

See [Security and operations](security.md) for quotas, ingress and backup requirements, and [Configuration](configuration.md) for the environment reference.

---

[Back to documentation](README.md)
