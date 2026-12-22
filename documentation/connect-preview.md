# Kavero Connect preview

[Documentation](README.md) / Kavero Connect preview

Kavero Connect runs image generation on your Windows PC for a paired Kavero account. The website handles requests, downloads and Gallery saving. The companion and the website are separate applications: installing or opening Connect does not start a Kavero website or its database.

Connect is currently a **private Windows x64 preview**, requiring .NET Framework 4.8 or later. macOS/Linux companions and a public installer download are not available. Fresh Windows installation, safe upgrades and public HTTPS delivery still need acceptance. The developer installer is not Windows publisher-signed; its private package signature is a separate integrity check.

### Install and open

Obtain `KaveroConnect-Setup.exe` from the operator of your private test deployment. When a local installer has been prepared, it is in `dist/KaveroConnect-Setup.exe`; `dist/` is generated output and is not included in a source checkout.

1. Double-click **KaveroConnect-Setup.exe** in File Explorer.
2. Click **Install on this PC** and wait for installation verification.
3. Click **Open companion**.

To open it again after closing it or restarting Windows, double-click the same installer and choose **Open companion**. The preview does not yet add a Start menu shortcut or start automatically at login. Keep the installer somewhere you can find it.

The installer bundles the companion's Node.js runtime. Launching the app does not require PowerShell, pnpm or manual engine configuration. Installation does not pair an account, accept model terms or download model files.

### Connect your account and prepare a model

Your operator must keep a Connect-enabled Kavero website running at the address shown in the companion. Use that website to sign in; the installer is bound to its configured address.

1. Open **Settings → Models (Model Hub)** on the website. Under connected computers, click **Connect computer**, enter a name and click **Get connection code**.
2. Enter the code in the companion and click **Pair**. If the code expires, request a fresh code on the website.
3. Compare the fingerprints shown on the website and companion. If they match, check the confirmation box on the website and click **Confirm computer**.
4. In the companion, click **Confirm account**. Review the website, account and fingerprint before approving that account's access.
5. Select a supported image model and click **Review & set up**. Review hardware compatibility, required disk space and all component terms. Setup begins only after you accept the displayed research/evaluation terms and click **Accept & set up**. Existing verified components are reused within the same installation.
6. Wait for **Model ready on this PC**, then click **Resume**. The website should show the computer as **Ready**.

The current Qwen research profiles target the supported Windows/NVIDIA hardware described under [local model requirements](local-models.md). The companion shows the selected model's actual compatibility and disk requirements. Pairing permission and model permission are separate; a paired computer is not necessarily ready to generate.

### Generate, save and close

On the website, open **Generate → My computer**, select your ready PC, enter a prompt and click **Create image**. The current Connect flow produces one 512 × 512 image with a prompt of up to 1,000 characters. When the result is available, use **Download PNG** or **Save to Gallery**. A paid provider key is not required for the supported local Qwen profile.

Keep the website and companion online for request delivery and result transfer. **Pause** prevents new jobs while allowing accepted work and result recovery to continue. **Quit** or the window's **X** closes the companion, including when the website is unavailable, and keeps pairing, model setup and unfinished jobs for reopening. Accepted native work may continue after the window closes; Quit is not cancellation. To cancel an image, use **Cancel original job** on the website.

Reopening starts paused. Keep using the same installation and browser account to recover an unfinished request, then Resume when ready. **Disconnect** is separate from Quit: it requires the website to confirm that accepted work has drained before removing the connection. **Remove app** in the installer removes companion code and retains model, result and connection data.

If the website cannot be reached, restore it at the address shown in Connect. Closing a local website's terminal can stop that website; reopening the companion alone will not restart it. If setup reports another local host using the engine, finish its jobs and stop it through its original launcher before retrying. Avoid running independent Local and Connect hosts against the same GPU ports.

For operators: Connect remains disabled by default in `.env.example`. Website delivery, native execution and results require their corresponding Connect gates and an origin matching the installer. Connect Gallery saving currently requires `kavero-managed` with `supabase-storage`; the default Local Docker filesystem destination does not establish Connect readiness. The current private developer artifact targets `http://127.0.0.1:3061`, while normal Local Docker runs at port `3000`. It needs a separately configured, opt-in development website at port `3061`; the installer does not redirect itself to port `3000`. HTTP loopback opt-in is development-only. This preview is not a public hosted release.

The separate `KAVERO_CONNECT_SETUP_ENABLED=0` flag keeps Remote model setup disabled. The private companion and gated website controls implement native checks, destination-bound review, Download, progress, Cancel and recovery using the original request key. The companion is not updated automatically. Installed consent/download/recovery and the full private website-to-companion journey still need user-run acceptance; keep this flag off for the current preview. Existing Local model setup and Generate behavior are unchanged.

---

[Back to documentation](README.md)
