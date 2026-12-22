# Authentication and email recovery

[Documentation](README.md) / Authentication

## Login methods

`KAVERO_AUTH_MODE` selects the login surface: `google`, `password`, or `google-password`. Enable the corresponding providers in Supabase separately. This setting does not create or disable providers. Local Docker installations can use `password`; installations supporting both methods use `google-password`.

Sign-in and registration have separate forms. When confirmation is required, registration moves to a dedicated **Check your email** screen with the entered address, resend and change-address actions. Registration can continue immediately when Supabase returns a session, such as local installations with email confirmation disabled.

Resend actions wait 60 seconds after a successful send or an email rate-limit response. This is a UI cooldown; Supabase enforces the actual sending and authentication limits. Refreshing the page does not bypass Supabase limits. A successful request does not prove that an email reached the recipient.

**Forgot password** requests a recovery email without claiming that an account exists. A verified recovery callback opens `/auth/reset-password`, validates the authenticated user on the server, and permits updating matching passwords. Expired or reused links offer another email request. A missing browser verifier also offers a fresh link in the current browser. Google failures restart Google sign-in instead of requesting an account-confirmation email.

Google Drive connection remains a separate authorization flow after signing in. Its callback is `/api/google-drive/callback`.

## Origins and redirects

Set `NEXT_PUBLIC_SITE_URL` before building to your canonical HTTPS origin, and set Supabase **Site URL** to the same origin. Allow that installation's `/auth/callback` in Supabase redirect settings. Add local callback URLs only for installations that need local development. Production uses the configured origin; development uses the current browser origin.

Google login's authorized redirect URI is the Supabase project's `/auth/v1/callback`, not the app's `/auth/callback`. The app callback exchanges the code and redirects to a safe path inside the application. Registration and recovery requests supply an explicit callback URL, including their flow and destination. Legacy code/error returns to the homepage are forwarded to the same callback or recovery screen.

## Email templates and browser compatibility

Existing templates using `{{ .ConfirmationURL }}` remain supported. These links use the normal Supabase verification step and app code callback. PKCE links must be completed in the browser where the request started. If the browser verifier is missing, request a fresh email in the browser where you will open it.

For confirmation and recovery links that can be opened in another browser, operators can configure Supabase templates to use `TokenHash` directly. The app callback verifies that token with Supabase and establishes the session in the browser that opened the email.

Confirmation template link:

```html
<a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&amp;type=signup">Confirm your email</a>
```

Reset password template link:

```html
<a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&amp;type=recovery">Reset your password</a>
```

These links use the canonical Site URL and continue to the default workspace after confirmation or password update. To preserve a requested workspace path, keep the existing `ConfirmationURL` template instead. The callback accepts only `signup`, `email`, and `recovery` token types. Recovery tokens always lead to password update, even if an unrelated `flow` parameter is present. Invalid or expired tokens lead to a fresh-email flow; unsupported types are rejected before verification.

Template changes are separate operator actions and are not applied by committing or deploying this code. Do not log full callback URLs or email tokens. Callback redirects send `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`, and error pages omit provider error descriptions and token values. A direct token link can be consumed by an email security scanner; test the mailbox providers used by your audience before selecting a template.

## Production email delivery

Configure custom SMTP in Supabase for public registration and recovery. The built-in email service is intended for testing, has restrictive sending limits, and offers best-effort delivery. No application environment variable enables custom SMTP: configure the SMTP host, port, credentials, sender address and sender name in Supabase.

Use a transactional email provider and verify the sending domain with its requested DNS records, including SPF and DKIM. Retain existing mail records used by other services; follow the provider's instructions for combining SPF rather than publishing multiple SPF records. Configure DMARC for the sending domain and check delivery logs, bounces and spam placement. Disable link tracking for authentication emails when supported, so verification links are not rewritten.

Set and monitor Supabase email/authentication rate limits according to provider capacity and expected traffic. Keep email confirmation enabled for public registration. The application does not change provider configuration, templates, limits, expiry, or SMTP credentials automatically.

## Acceptance checks

- Test Google login and logout on the real HTTPS origin.
- Register a new email account, confirm it, and check the original confirmation tab resumes on return to focus.
- Request another confirmation email after the cooldown; confirm that stale and expired links provide a useful retry.
- Request a password reset, update the password, then sign out and sign in with the new password.
- Check recovery for a nonexistent address without disclosing whether an account exists.
- Test a link in another browser with the selected template and check email-scanner behavior.
- Check native form validation, keyboard focus, mobile scrolling, and both login-mode configurations.

Automated UI and callback tests mock Supabase. They do not prove production email delivery, provider configuration, or live session exchange.
