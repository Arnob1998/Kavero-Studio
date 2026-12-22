# Local models

[Documentation](README.md) / Local models

Local inference is optional. You can use hosted providers, local models, or configure models later. Choosing one starting source does not remove the others.

## Set up a model

1. On supported Windows x64, run `pnpm run setup` and select **Local models**. For an existing installation, allow updates to non-secret values if Local is currently disabled.
2. Start Kavero with `pnpm setup:run`, sign in and follow the model-specific Model Hub link printed by setup.
3. Review hardware requirements, disk space and model terms. Downloads start after acceptance.
4. Wait for setup to finish, then use **Generate > Local**.

The launcher manages the host helper. Plain `docker compose up` does not perform the complete Windows host setup. Changes to bundled helper code require an orderly launcher restart.

## Hardware, model selection and storage

On supported Windows x64 machines, **Generate → Local** offers the user-selected Qwen image research profile. Kavero checks the GPU/RAM, shows the pinned model terms, and downloads and installs the engine, model, encoder and VAE after you accept. No separate ComfyUI installation, planning model or paid provider key is needed. Initial support is one NVIDIA RTX 30/40 GPU with at least 8 GB VRAM and 16 GB RAM; other eligible GPUs have no measured timing yet. Operators can disable Local by setting `KAVERO_LOCAL_GENERATION_ENABLED=0` in `.env.docker.local` before starting the stack.

For the separate Windows companion that connects a PC to a Kavero website, see [Kavero Connect](connect-preview.md).

Local generation saves to the configured destination; inference on your GPU does not change that destination. The default Docker setup uses local managed storage and does not need Google sign-in. Deployments configured for Drive use a separate **Settings → Storage → Connect Drive** connection; live acceptance of local-generation Drive saves is still pending.

Model Hub starts with an editable popular-family collection including Qwen, FLUX, Stable Diffusion, Z-Image, MiniMax and Hunyuan. The catalog is `src/modules/model-providers/local/popular-image-models.json`; verified publisher logos are bundled under `public/models/catalog` with source/hash attribution. These are curated starting picks, not an automatic live top-six ranking. Open a family to select an official repository or a clearly labeled community package; file choices and licenses are inspected from Hugging Face on selection. **Browse Hugging Face** retains live search, task/format filters and paging, and **Add from Hugging Face** accepts custom links. Catalog inclusion does not grant compatibility: installation still requires a verified recipe, currently Qwen Q4/Q3. Local/remote GPU destination assessment is deferred. Use `pnpm.cmd dev:local` for hot reload; bundled helper code changes still require an orderly `setup:run` restart.

Model Hub navigation is **Local models | Remote | Cloud providers**. Remote reuses Kavero Connect pairing/status and now has its own popular/live catalog plus **Check a model link**. Select a model destination, open a source, and explicitly check compatibility to see runtime, hardware, storage, permission and availability evidence. Remote metadata does not require the local helper; existing private Connect/origin/account gates still apply. Missing measurements remain Not verified; reported GPU totals alone do not establish candidate compatibility. A fresh matching active binding can identify an existing verified workload. This preview does not install models, grant permission, or select a generation destination. Local model details have the same check section while keeping their existing terms/setup flow. Direct entry is `/settings/models?source=remote`; `source=computers` remains an alias. Generic remote installation and missing companion measurements remain future work.

## If setup fails

Check the hardware and disk-space messages in Model Hub. Do not treat a model's presence in search as proof that it can run. For shared GPU/engine conflicts, finish work and stop the original launcher before retrying. See [Troubleshooting](troubleshooting.md).

---

[Back to documentation](README.md)
