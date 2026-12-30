# Data and recovery reference

[Documentation](README.md) / Data and recovery reference

Apply the [canvas integrity migration](../supabase/migrations/202612120001_canvas_integrity.sql) and [prompt reference storage migration](../supabase/migrations/202612120002_prompt_reference_storage.sql) before running the updated application against an existing database. Both the local Supabase and Docker Compose bootstrap scripts include these migrations. They add transactional page operations, protection for the last page, and owned prompt reference files.

Apply the [library reads migration](../supabase/migrations/202612120003_library_reads.sql) for library totals, prompt search and pagination indexes. It is included in both bootstrap paths.

Apply the [generated-save contract](../supabase/migrations/202612130001_generation_save_contract.sql), then its [multi-output compatibility update](../supabase/migrations/202612130002_generation_save_variants.sql), before using save retries or deleting Gallery files with this version. Both bootstrap paths include them. Save retries reuse the original output and destination, without another model call. Pending image bytes are kept in this browser by account; download the images if browser recovery reports a storage failure. Clear browser data only after saving or exporting any retained results.

Apply the [generation submission contract](../supabase/migrations/202612130003_generation_submissions.sql) after those two migrations **before generating with this version**. Both bootstrap paths include it; an existing installation must upgrade first. Missing submission tracking fails closed before provider dispatch. API clients must supply a stable `clientRunId` (missing ID returns 400); Studio's normal, edit and sequence requests already supply it. Repeating that owner-scoped ID returns 409 without another model call; different parameters under the same ID also conflict. Use a new ID only for a deliberate new generation. Requests are fingerprinted without storing prompts, credentials or image bodies in submission receipts.

Dispatched receipts are never expired into retry permission. Lost dispatch acknowledgements, process termination and network failures may leave work unknown even when no paid call actually began. Output/save IDs are fixed by the submission, and deleting Gallery history does not release the submission ID. Minimal dispatch/hash receipts remain until account deletion; no automatic receipt pruning is installed. The browser retains owner-scoped submission IDs in IndexedDB before dispatch. After an interruption or refresh, **Check previous generation** checks status without another generation request; **Open saved images** reads confirmed Gallery originals. Status checks never regenerate or recreate deleted history. A new normal generation/edit gets a fresh UUID only when explicitly submitted. If browser identity storage is unavailable, generation stops before provider work. Sequence recovery may accept an original matching saved frame, but missing history or elapsed time never permits retrying an uncertain paid frame. Save-only recovery continues through the existing generated-save contract.

Studio stores recovery dismissals separately for each account in the current browser profile and origin. Clearing site data also clears those preferences and can erase local drafts. Use **Recovery history** to check a hidden request. Check status before trying a save again. Download unsaved originals on the device that received them. A new generation can incur a separate charge.


Reload open browser tabs after upgrading so saves include the server version they started from. Conflicting saves retain a local recovery copy. Older browser drafts without account information remain stored locally and are not automatically restored into a signed-in account.

Saved prompt lists load reference images on demand. Reload older tabs before editing saved prompt references so their updates include the version loaded by the editor.

New prompt images use the configured storage provider. Managed storage uses the private `kavero-prompt-references` bucket or the configured local filesystem backend. Connected storage uses the user's existing Kavero Drive folder. Text-only prompts need no storage connection, and older inline references remain readable without a backfill.

Unused uploaded references become eligible for cleanup after 24 hours. Opening the prompt library, saving or deleting prompts requests a bounded cleanup batch. Shared files stay while any saved prompt uses them. Interrupted or failed cleanup is retried on later activity. Uploads with an unconfirmed file receipt are retained for reconciliation.

Libraries load 24 records at a time with Load more controls. This does not limit how many records an account can keep. Prompt search covers saved names and text across the library. Asset selection applies to loaded items, and the usage cards show full-library totals.

Design/template lists and saved prompt summaries reuse browser-memory results for 60 seconds after account verification. Confirmed changes invalidate affected lists, and account changes clear private results. List reads do not automatically retry or refresh on focus/reconnect; focus verifies account identity separately. Canvas drafts, editable design documents, prompt image details and generation/save recovery use their existing systems. Use the design library's Refresh control for an immediate fresh list; reloading clears the memory cache.

Gallery cards load lazy 640px WebP previews through the authorized image-content route. Original downloads keep the same URL and bytes. Preview results stay in a bounded process-local memory cache for 60 seconds; every request still verifies the signed-in owner and image row, and Drive checks retain the original-account requirement. The first request reads the full original; another server process or an expired cache reads it again. Preview decoding accepts PNG/JPEG/WebP up to 32 MiB and 16,777,216 pixels, with two active operations and sixteen queued per process. Oversized, unsupported or damaged files may have no preview; their original download remains available. No preview files are uploaded or added to Gallery history.

For API consumers, the design list now returns `{ designs, nextCursor }` with summary fields. Read a design's existing detail route for canvas JSON and pages. Asset and prompt list responses also include `nextCursor`. Cursors are specific to their list and search, and refresh starts a new view of concurrent changes.

---

[Back to documentation](README.md)
