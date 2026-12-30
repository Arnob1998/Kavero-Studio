# Generation recovery

Start with [the recovery decisions](./persistence/recovery.ts) and the [save receipt contract](./persistence/save-contract.ts). See the [glossary](../../../GLOSSARY.md) for output and save terminology.

| Question | Code to read |
| --- | --- |
| Which account can restore a draft? | [Recovery hook](./components/use-save-recovery.ts) and [account-switch tests](./components/use-save-recovery.test.tsx) |
| When can the browser release originals? | [Pending output store](./persistence/pending-output-store.ts) and [receipt checks](./persistence/recovery.ts) |
| Which files can I retry? | [Save controls](./components/generation-save-controls.tsx) |
| What happened to my submission? | [Status](./services/submission-status.ts) and [history](./components/submission-recovery-panel.tsx) |
| Who can update a queued job? | [Job writes](./services/generation-job-writes.ts) and [worker tests](./services/generation-worker-storage.test.ts) |
| Where are dismissals recorded? | [Notices](./persistence/recovery-notices.ts) |
| What if storage changes mid-save? | [Save service](./persistence/save-service.ts), [storage](./persistence/save-storage.ts) and [destination identity](../storage/managed/restore-location.ts) |

## Browser drills

Keep the original browser profile until you recover your files. After an interruption, check status before retrying a failed save. Starting a new generation can incur another charge.

Studio dismissals are local to the account, origin and browser profile.

Run from the repository root with Docker Compose and Playwright Chromium. These drills use disposable accounts and simulated providers.

| Scenario | Command |
| --- | --- |
| Direct save retry | `node scripts/verify-generation-retry.mjs sync` |
| Queued save retry | `node scripts/verify-generation-retry.mjs queue` |
| [Queue deduplication and cancellation](../../../tests/generation-queue.spec.ts) | `node scripts/verify-generation-retry.mjs cancel` |
| [Sequence recovery and resume](../../../tests/sequence-recovery.spec.ts) | `node scripts/verify-generation-retry.mjs sequence` |
| Download after reload without a receipt | `node scripts/verify-generation-retry.mjs download` |
| Reconnect with the draft intact and no provider calls | `node scripts/verify-generation-retry.mjs storage` |

## Interrupted file writes

Run `pnpm run check:storage` for [volume replacement](./persistence/storage-volume.test.ts) and [interrupted saves](./persistence/save-service.test.ts). File operations and database updates cannot be atomic. Use the [separate database checks](../../../documentation/development.md#focused-verification) for concurrent writes.
