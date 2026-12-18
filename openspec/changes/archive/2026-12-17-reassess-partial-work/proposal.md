# Proposal

## Why

When a Revise, Apply or Repair worker is interrupted, its partial edits and checked boxes stay in the checkout. Ordinary resume reroutes through Review and Apply, but neither Review nor the next writer is told that an earlier writer was interrupted or what it may have changed. A writer can then trust checkboxes it did not verify, redo or overwrite work, or miss edits outside its authority. Automatic recovery, a later increment of the interrupted-delivery plan, will reuse this resume path, so partial work must be reassessed safely first.

## What Changes

- On resume after a Review, Revise, Apply or Repair interrupted without a reusable result, Loop records the interrupted writer's phase, call, worker and last write grant, and preserves partial edits, checklist progress, outstanding findings and revision limits.
- The next Review compares the live plan, task state and implementation with the last trusted inputs and the grant history. It routes through fresh independent Review, or through the required Revise and Review when the plan changed.
- The next writer's assignment tells it to inspect the existing diff against tasks and findings before editing. After an interrupted writer, Loop turns a Review that classifies scope as beyond-scope, or omits the classification, into an owner decision that quotes Review's reason, so changes outside the change's authority or with uncertain effects are held for inspection. Review reports checked tasks it cannot verify in its evidence, and the next writer or Verify redoes or confirms them. A checkbox alone never proves implementation or authorizes archive.
- A result saved before stock lost its reply is reused only through the existing exact accepted-result protocol. Otherwise a fresh independent assessment runs.
- Document this in the resume guide.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Run control and recovery covers resume after an interrupted writer.

## Impact

Code: `src/loop.ts` (resume arguments, routing and the post-interruption scope hold) and `src/workflow.ts` (Review and writer assignments). Tests: `tests/workflow.test.ts` and its shared harness. Docs: `docs/guides/review-repair-resume.md`. No schema migration beyond the JSON body, and no dependency changes.
