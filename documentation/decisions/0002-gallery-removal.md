# Claim Gallery removal before deleting files

A save can publish another image between opening a folder and deleting it. Gallery checks the original destination for file deletion where available, [claims removal](../../src/modules/gallery/services/prepare-save-deletion.ts) to protect linked work and stop competing publication, then reloads the claimed folder before removing files. The extra read catches late images and lets Gallery stop if it cannot confirm the set.

Storage and database writes are separate. Keep the Gallery records on a reported file failure so cleanup can be retried. Some files may already be gone, even when the records remain.
