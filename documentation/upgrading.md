# Upgrading

[Documentation](README.md) / Upgrading

Use this procedure for an existing installation. Database changes and application deployment are separate operations.

## Before updating

1. Save/export unfinished work, including browser-retained outputs and drafts. Do not clear browser data to troubleshoot an unsaved result.
2. Back up the database and managed objects together. Verify how you will restore them.
3. Record the running application commit and configuration. Review the changes between that version and your target release.
4. Plan a maintenance window if migrations change write contracts.

## Apply the update

1. Review [all migration files](../supabase/migrations) in filename order and compare them with your database migration history. Do not blindly reapply SQL or assume the base schema includes every later migration.
2. Apply missing required migrations before starting application code that depends on them. The local bootstrap paths include migrations, but a hosted application build does not run them.
3. Update dependencies with `pnpm install --frozen-lockfile` after checking out the desired release/commit.
4. For Local Docker, run `pnpm setup:run` to rebuild and start. For a hosted install, rebuild and redeploy using your production configuration.
5. Reload open browser tabs before editing or generating.

The December migrations cover canvas integrity, prompt reference storage, library reads, generation save/submission tracking, canvas parent revisions and capacity, and prompt recovery claims. Review each applicable SQL file, including `202612130004_canvas_parent_revision.sql`, `202612130005_canvas_capacity.sql` and `202612130006_prompt_recovery_claim.sql`; the older migration notes are not an exhaustive upgrade manifest.

## Saved generations and Canvas

Apply [202612220001_canvas_gallery_links.sql](../supabase/migrations/202612220001_canvas_gallery_links.sql) before enabling this release. Allow time for indexes over existing designs and pages. Stop older application instances during the upgrade so they cannot remove files without checking links.

Generate reads saved runs from the signed-in account's Gallery. Open a result after reloading, save it in Canvas, and verify that Gallery blocks deleting either the image or its run until all linked layers are removed and saved. Existing independent uploads stay separate. Keep the original storage connection available. If removal fails after a deletion claim, retry removal before attempting to reuse the image.

New uploaded references may be retained in this browser for up to ten runs per account, with a combined limit of 24 MiB of encoded data. Entries older than 30 days are discarded on cache access. Gallery deletion does not erase browser storage. Older uploads and other devices may only show reference names.

## Background generation

Apply [202612220002_generation_jobs.sql](../supabase/migrations/202612220002_generation_jobs.sql) after the shared migrations above, followed by [202612220003_generation_worker_health.sql](../supabase/migrations/202612220003_generation_worker_health.sql). Stop writers and drain older workers before upgrading. Restart the new workers before opening web traffic. Check that the health query below returns true. When rolling back, drain jobs first and keep the matching app and database versions together. An older worker can expire waiting jobs after an hour.

Studio can run the worker entirely on the self-hosted installation. It uses the existing Supabase database, model gateway, and storage configuration. Keep the managed filesystem volume mounted across restarts. The existing local-model and connected-computer runtimes keep their own job handling.

Local Compose runs a worker inside the app by default. On hosted installations, set `KAVERO_GENERATION_QUEUE=worker` on at least one continuously running Node app replica. Use `client` on web-only replicas sharing its database. Use the same deployment profile, storage access, model configuration and limits across workers. A serverless request alone cannot run the worker. Leaving the variable unset outside Compose or setting it to `off` preserves synchronous requests. Drain jobs before disabling workers. Keep a worker running for cleanup.

- `KAVERO_QUEUE_CONCURRENCY` defaults to 2 active jobs across replicas. `KAVERO_QUEUE_PER_OWNER` defaults to 1. Both accept 1 through 32. The separate generation concurrency setting governs variants.
- Each account can have eight unfinished jobs, with 128 total. Eight partial results also pause admission until recovered or expired. Queued JSON is limited to 32 MiB including encoding. Lower deployment limits still apply.
- Workers report availability even when all their slots are busy. A missing heartbeat or a gap of 30 seconds pauses new queue entries. Previously accepted jobs remain visible and waiting jobs can be cancelled. The queue retains waiting prompts and references until claim or cancellation, even during a long outage. Waiting jobs resume automatically when a worker returns and can incur charges then.
- A returning worker marks running jobs interrupted after two minutes without a job heartbeat. It never automatically repeats a claimed generation. Check submission status and Gallery before another paid attempt. Stopping an active provider is best effort.
- Saved images are linked by ID. Temporary unsaved bytes, job labels and results are private to the account through the app. A running worker removes finished rows after 24 hours. Download or retry failed saves promptly. Storage limits or a process failure before persistence can prevent recovery.
- The browser submits sequence frames individually. Accepted frames survive navigation. Reopen the sequence to continue frames that have not been submitted.

From a trusted database console, check the shared worker signal with `select public.generation_worker_available();`. Alert if it stays false while queue mode is enabled. Verify that at least one persistent app replica uses `worker`, shares the web database and can call the claim function. A true result confirms recent polling only. Monitor job age and provider availability separately. To stop previously accepted work from running when service returns, cancel it while it is waiting.

To verify, submit a generation, choose **Run in background**, reload, and open the completed job. Confirm the image appears in Gallery once. Check that cancelling a waiting job prevents dispatch.

### Storage changes and account removal

Drain older queued requests before switching worker versions. New jobs retain the original destination identity without a Drive token. Jobs without a verified destination, including older payloads, return download-only results. Download those results before the queue expires. A registered save can be retried after restoring its original Drive account or storage volume. Retrying a save does not rerun the model.

Before removing an account, stop new submissions for that owner, cancel waiting jobs and let active uploads settle. Record outstanding image and metadata references before removing the owner. Keep the inventory private. Check both Gallery records and generation save mappings for partially uploaded files. An interrupted cleanup can leave a file without a Gallery entry.

For managed files, verify the original volume or bucket and exact owner before retrying cleanup. Recheck references in Canvas designs and pages, Gallery and pending saves. Preserve any file whose ownership or references are uncertain. Reconcile remaining objects with the inventory after cleanup. Database cascades cannot remove external objects. Drive files remain with their owner. If the account is disconnected, record inaccessible files and have the original Google account owner review them in Drive.

On self-hosted Studio, keep the web app and workers on the same storage configuration. If submissions cannot be paused per owner, use a maintenance window. Do not remove the Auth user until the storage inventory has been reconciled or any inaccessible files have been documented.

## Rehearse a managed filesystem restore

**Upgrading from rounded filesystem IDs.** Older versions could round large directory IDs, especially on Windows. Finish pending local generation saves before upgrading. For pending Gallery saves, take the source snapshot below with the old version and verify it with the new version before reopening writes. If a pinned save or restore mapping stops matching, keep the original volume and backup. Do not edit the recorded ID or bypass verification.

Use this procedure for Gallery generation saves on the local filesystem. Back up the database, managed files, Supabase objects, configuration and encryption material together. Store secrets separately from logs and public build artifacts. Keep private account connections and credentials out of staging. A database dump alone cannot reconstruct external files.

1. Close writes and new submissions. Allow active work and saves to finish. Stop every worker and scheduler. Confirm there are no active jobs in the database. Record queued IDs separately. If dispatch might already have happened, reconcile the provider receipt before allowing a retry. Never run the original and restored workers on the same backlog.
2. With writers stopped, run the snapshot command below inside the source runtime. Keep its one-line manifest in the trusted backup record, outside the managed root. Use a consistent database backup or stop PostgreSQL cleanly before imaging volumes. Label the backup with the application commit, database version, configuration and migration list.
3. Restore to clean volumes and a compatible database version. Keep the old volumes intact. Check the database, owner inventory and separate Supabase object storage against the same backup. Run verification in the destination runtime with the final mount path. A changed path, device or inode normally blocks retrying a pinned save.
4. Only if verification succeeds, set `KAVERO_VERIFIED_STORAGE_RESTORE` to the exact single-line verification output in the destination server environment. Recreate the application and worker processes with that value. Keep it configured for later saves and snapshots. Repeat verification after another remount. Each distinct physical mount needs its own verification.
5. With public writes still closed, verify the owner can reopen a linked design and read the original Gallery bytes. Check a second account cannot read them. Resume one worker and confirm a known pending request completes once. For an already generated image, retry saving only. Confirm the job ID and provider request count before scaling up.

For Node, set `KAVERO_LOCAL_STORAGE_ROOT` to the absolute managed directory and run these commands on the respective hosts.

```sh
node scripts/storage-restore.mjs snapshot
node scripts/storage-restore.mjs verify '<trusted-source-manifest>'
```

For Compose, use your installation's normal project name, configuration and environment file on each host. These commands use the app mount without starting the web server or dependencies.

```sh
docker compose run --rm --no-deps -T app node scripts/storage-restore.mjs snapshot
docker compose run --rm --no-deps -T app node scripts/storage-restore.mjs verify '<trusted-source-manifest>'
```

The check streams file contents and compares their relative paths and digests. It rejects extra, missing, renamed or changed files, links and special files. An empty target cannot prove continuity. If the trusted source manifest is missing or verification fails, keep the original volume and recover the matching backup. Never construct the mapping manually. This check covers managed files only. Verify the matching database and external providers independently. It does not change Drive, Supabase project or local model installation identities.

### Rollback

If an upgrade fails, keep ingress and workers off, retain the failed state for investigation, and switch to a separate copy of the pre-upgrade database, objects and matching application/configuration. Use the exact prior database engine for a physical volume restore. Check migration versions and ownership, then authenticate and reopen a pre-upgrade design. Account for any writes after the snapshot before reopening access. Never roll newer queue state back into a runnable older copy without reconciling dispatches.

## Verify before reopening access

Sign in, load an existing design, save a change, inspect prompt references, generate an image, save it and reopen it from Gallery. Confirm recovery remains available after a refresh. Test ownership boundaries with a second account.

For historical object paths, review the [managed storage compatibility requirements](security.md) before rollout.

## If the upgrade fails

Keep registration/writes closed while investigating an incompatible schema. Capture the failing migration or startup error without secrets. Reverting application code alone may not undo schema changes; use a reviewed rollback plan or restore the matching database/object backup. Never delete volumes as an upgrade repair step.

See [Data and recovery reference](data-and-recovery.md) for detailed submission, save, migration and API compatibility behavior.

---

[Back to documentation](README.md)
