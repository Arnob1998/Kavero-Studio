# Reviewing automated checks

The Gallery recovery workflow runs on pull requests, pushes to dev or main, and manual dispatch. Check both jobs for the same revision in GitHub Actions. A skipped, cancelled, timed-out or missing job leaves that revision unverified. A green database summary covers only its own job.

| Job | Reproduce from the repository root | Evidence |
| --- | --- | --- |
| gallery on Windows | `pnpm run check:quality` | Failure reporting tests, capabilities, dependencies, types, Gallery and storage |
| database on Ubuntu | `pnpm run check:database` | Save and submission SQL assertions plus concurrent model checks against disposable PostgreSQL and PostgREST |

Use Node 24.11.1, pnpm 11.5.2 and `pnpm install --frozen-lockfile`. The database command requires a local Docker engine running Linux containers. It uses fixtures without live credentials. No browser journey or paid request runs here.

## When a check fails

1. Open the failed step and read its summary. Follow the proposed reproduction command. If startup failed, restore the toolchain or Docker before investigating application behavior.
2. For a database failure, inspect the first failed assertion. A successful exit without the expected evidence also stops the run. Review changes to the SQL assertion count and output format alongside the evidence checks in `scripts/check-database.mjs`.
3. Propose the smallest fix with a regression case. Run the failing command, then both jobs again. If the workflow itself reported a false success, keep the affected path under manual review until a known fault fails and recovery passes.
4. If interrupted locally, identify containers from this run by exact ID before cleanup. Never prune shared Docker resources.

The workflow has read-only repository permissions. It publishes results to the current run and does not apply fixes, merge changes or deploy. Branch protection and any unattended action require a separate repository decision.
