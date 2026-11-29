# Tasks

## 1. Checker verdicts

- [x] 1.1 Validate clean outcomes before saving worker results. Cover both phases with a finding, Verify with no checks or whitespace-only checks, clean Review without checks, and Verify with at least one nonblank check. Assert rejection leaves the live checker able to submit a correction.
- [x] 1.2 Apply the same validation before consuming a saved checker result. Seed invalid Review and Verify results, restart the coordinator, and verify that the original checker can correct the verdict while Apply or Sync remains ineligible. Exercise both a corrected findings round and successful clean clearance.

## 2. Verified store index

- [x] 2.1 Add versioned per-change index evidence to host and shared worker capture, reusing the existing scoped Git records. In a real separate Git store, verify that staging only this change's `tasks.md` alters the evidence with identical working bytes. Check a nonempty baseline, empty entries, a non-Git store, and staging by an independently claimed sibling.
- [x] 2.2 Carry the binding through coordinator freshness comparisons, Sync preparation and receipts, Archive clearance and worker grant construction. Test that a staged-only edit after Verify requires a new Verify before Sync, and that drift after a partial Sync or at Archive clearance cannot authorize further writes or launch using stale evidence.
- [x] 2.3 Regenerate the worker library and exercise issued Sync and Archive commands after an index-only edit between grant and execution. Verify the main spec is byte-identical after the refused write and no OpenSpec Archive process starts after the refused launch.
- [x] 2.4 Compare the original binding during post-move delivery, checking the original active index entries and the confirmed destination. Test independent drift at each path, the retained archive and claims, and a parent discrepancy report with zero completions. Verify a stable staged baseline and independently claimed sibling staging permit ordinary delivery.

## 3. Archive confirmation and recovery

- [x] 3.1 Reconfirm the same archive against verified artifacts and actual active-path absence as the final awaited check before completion and release. Inject recreation of an empty active directory during final validation and separately change the recorded archive. Assert the stored path, retained claims, reported discrepancy, no completion and no repeated move.
- [x] 3.2 Keep supported v3, v5 and v6 receipt comparisons and move-proof rules when introducing the new format. Exercise the final-confirmation race across supported formats, including after v3's last historical validation. Check eligible older deliveries still complete once and uncertain or incomplete receipts retain their existing recovery outcomes.
- [x] 3.3 Run the coordinator, evidence and packaged-worker regressions, `npm run typecheck`, and the full test suite. Confirm an ordinary clean run syncs, moves once, delivers one completion report and releases its claims.

## Workflow follow-up

- After independent Review, Apply and Verify, run the authorized Sync and Archive for this change.
