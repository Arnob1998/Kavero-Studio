# Generation recovery

Start with [the recovery decisions](./persistence/recovery.ts) and the [save receipt contract](./persistence/save-contract.ts). A generation request, a requested variant, an output and its Gallery image each have their own identity. One variant can return multiple images.

| Question | Code to read |
| --- | --- |
| Which account can see a run or restore its original? | `runOwner`, `visibleTo`, `draftKey` and [the recovery hook](./components/use-save-recovery.ts) |
| Can we forget a request or release the retained originals? | `receiptCoverage`, `confirmedRun` and [the pending output store](./persistence/pending-output-store.ts) |
| Which bytes can be retried? | `saveActions` and [the save controls](./components/generation-save-controls.tsx) |
| How do we learn what happened? | [Submission status](./services/submission-status.ts), `summarize` and `reconcileRun` |
| Where does the notice go? | [Recovery history](./components/submission-recovery-panel.tsx) and [notice storage](./persistence/recovery-notices.ts) |

Keep the client request ID before sending paid work. Check status with GET. Match a receipt by output ID and unique Gallery ID within the original owner and batch. A missing or ambiguous receipt keeps the original recoverable. Retry only a confirmed failure. A restored browser draft or a retry with a lost response needs a fresh read first. Opening saved images is a read-only view of whatever was readable.

A draft belongs to one signed-in account. Its IndexedDB key pairs the owner with the batch ID, or with the submission ID when the receipt is absent. If both IDs are present they must agree. A client run ID alone cannot restore a draft. Signing out clears the picker and current result while retaining the account’s persisted originals. The picker receives keys and prompts. The recovery hook rechecks ownership at selection time.

Run `node scripts/verify-generation-retry.mjs download` to verify that a receipt-less original survives reload and downloads before a manual check enables retry.

A confirmed pre-dispatch cancellation ends that variant without increasing the saved count. Unknown outcomes stay open. An explicit new generation can incur another charge.

Studio stores dismissal in local storage for this browser profile, origin and account. Retained bytes stay in the receiving browser. On load and window focus, compare the dismissed revision with the current status. A changed outcome brings the notice back. Manual checks can also reconcile retained drafts.

Run `pnpm run check:gallery` for the fast tests. For changes to persistence, use the local browser and SQL drills in [development](../../../documentation/development.md).
