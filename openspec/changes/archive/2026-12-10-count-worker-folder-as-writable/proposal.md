# Proposal

## Why

Before Revise, Apply and Archive edit anything, Loop asks the worker for "the effective writable roots or unrestricted policy provided to this worker" and refuses clearance unless those roots cover the pinned checkout and planning root. The instruction never says that the worker's own working folder counts. Loop already proves each worker runs in the pinned environment, whose folder is the checkout. In a real run, one of three Archive workers in the same environment reported only its thread-storage folder, was refused twice with a message that did not say what was missing, and blocked the run. Resuming then repeated Review, Apply and Verify, about 23 minutes, to reach Archive again.

## What Changes

- The worker assignment states what to report at begin clearance: the worker's working folder, which is the pinned checkout, plus every additional writable folder it was given, such as a registered store's folder. It reports `unrestricted` only when its permission policy has no folder limit.
- A writable-scope refusal names the missing root and the folders the worker reported, and says what to report instead, so the worker can correct its report in the same call.
- The check itself stays as it is: Loop still requires the reported scope to cover the pinned checkout and planning root, and still checks filesystem access.

Out of scope:
- Resuming a handoff straight to Archive after an Archive blocked before any write. Resume still starts a new attempt at Review. This is deferred until blocked Archives recur for other reasons.
- Deciding the checkout's write access from BB evidence (pinned environment and permission mode) instead of the worker's report.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: "Supported planning and implementation locations" gains scenarios for what a worker reports as its writable scope and for an actionable refusal when that scope misses a required root.

## Impact

- `src/workflow.ts`: the begin-clearance sentence in every phase assignment.
- `src/host-workspace.ts`: the `confirmWritable` refusal message.
- `docs/guides/start.md`: one sentence in the workspace checks paragraph.
- `tests/preflight.test.ts` and `tests/workflow.test.ts`: refusal content and assignment wording.
- No change to the CLI, handoff records, RPC contracts or the stock workflow's phase sequence. The workflow source text changes, so the installed plugin must be updated before new handoffs use the new wording.
