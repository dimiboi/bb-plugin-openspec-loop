# Proposal

## Why

The archived reassess-partial-work increment records an interrupted writer on resume and makes Review and the next writer reassess its partial work. It does not keep the inputs that were last trusted before the first untrusted write. Resume deletes the clearance record, and a retry overwrites `clearance.before`. If reassessment is interrupted again, for example an Apply retry or the fresh Review fails before a reusable result, a later resume after reload can compare against inputs that already include the untrusted edits. A box checked by the interrupted writer could then look like accepted progress.

## What Changes

- Store the last trusted inputs in the interruption record, taken from the interrupted writer's clearance before any write. Keep them, with the outstanding findings, across further interruptions of retries or Review until an accepted Apply result, or a non-blocked Review of an interrupted Review, clears the interruption. An accepted Revise, or a within-scope Review over an interrupted Apply or Revise, leaves it open and keeps the trusted inputs unchanged.
- Make the trusted inputs the baseline wherever the loop compares against inputs while an interruption is open: the Review assignment and prompt, and the Revise write-scope guard while a Revise interruption is open, which uses the interrupted Revise's own clearance `before` stored on the interruption so earlier Apply edits do not block the retry. Edits left outside planning artifacts by an interrupted Revise are held as an owner decision at resume; answering it accepts the live inputs as the baseline recorded on the interruption, so the retried Revise and Review proceed without a guard throw or a repeated hold. The scope change's revisit list keeps listing a box the interrupted writer checked, and never records it as accepted. An interrupted writer with no clearance for its own call falls back to the last accepted snapshot (`applied ?? reviewed`), or is held as an owner decision when there is none. Never use live inputs.
- A repeated resume after reload carries the same interruption, trusted inputs, findings and inspect-first prompt. A newly checked box is never proof, and fresh independent Verify stays mandatory.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Run control and recovery keeps interruption context across a second interruption.

## Impact

Code: `src/handoffs.ts` (the `Interrupted` record), `src/loop.ts` (resume, clearance, retry handling and write-scope guard) and `src/workflow.ts` (the interrupted Review prompt). Tests: `tests/workflow.test.ts`. No dependency or CLI changes.
