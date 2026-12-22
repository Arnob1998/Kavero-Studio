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

## Verify before reopening access

Sign in, load an existing design, save a change, inspect prompt references, generate an image, save it and reopen it from Gallery. Confirm recovery remains available after a refresh. Test ownership boundaries with a second account.

For historical object paths, review the [managed storage compatibility requirements](security.md) before rollout.

## If the upgrade fails

Keep registration/writes closed while investigating an incompatible schema. Capture the failing migration or startup error without secrets. Reverting application code alone may not undo schema changes; use a reviewed rollback plan or restore the matching database/object backup. Never delete volumes as an upgrade repair step.

See [Data and recovery reference](data-and-recovery.md) for detailed submission, save, migration and API compatibility behavior.

---

[Back to documentation](README.md)
