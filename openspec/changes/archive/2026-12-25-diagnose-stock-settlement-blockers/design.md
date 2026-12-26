# Design

## Context

In `tests/stock-integration.py`, `terminal()` filters parent reports by phase and stock status, then checks the report's run against its notification. The Verify and Revise blocker reports miss that filter during Archive waits. `close-archive` waits for the saved Archive escalation, moves the fixture change, then calls `close` explicitly. Its refusal arrives as a command error. The hosted traces record denials involving four processes, including one transient worker gate error. The stock runner currently dumps raw traces and log tails on failure.

## Goals / Non-Goals

- Bound the change to observing the two Archive waits and reporting failures in those cases and `close-archive`.
- Keep the cases' explicit owner actions, fixture semantics and assertions. Loop continues to own settlement, release and recovery decisions. Linux process detection is outside this change.

## Decisions

### Observe the active run chain

Give each changed wait a name and explicit expected phase and outcome. Anchor `archive-dispatch` at its acknowledged submission and the second `apply-drift` wait at the acknowledged resume, linked back to the exact answered Apply run. Require a genuine matching Loop advance report that binds the candidate before accepting an automatic successor from stock history. Verify the direct `resumedFromRunId`, origin, handoff, phase and exact attempt from that binding. Every phase gets a new attempt. A stock fork alone provides no Loop binding proof. Cache verified links within the wait and cap every history read and sleep by the remaining monotonic budget.

Evaluate the current matched run from the available observations before acting on a historical blocker. A proven direct successor supersedes the predecessor's blocker. A missing, conflicting or unverified link cannot establish progress. Use the matching report's `settlement` field, terminal stock state and held checkout to identify a hard blocker. `settling` is progress. Worker `waiting` events with `gate-error` are contextual evidence, including when a later `cleared` event makes the error transient. The driver consumes existing reports and issues no additional advance, resume, close, release or native archive call.

### Preserve distinct case outcomes

| Case | Expected outcome | Incident observation |
| --- | --- | --- |
| `archive-dispatch` | `failedDispatch` in Archive, zero calls, claim held | Succeeded Verify blocked before Archive dispatch |
| `apply-drift` | Successful Archive on the resumed chain with confirmation, release and one native invocation. Held `settling` can precede release on the same run | Succeeded Revise blocked before the next phase |
| `close-archive` | Saved Archive escalation before the fixture move, then a successful explicit close and the existing idempotence controls | Explicit close refused settlement after the expected escalation |

The close fixture resolves the saved `latest` pointer through the current, non-superseded acceptance. Loop stores the run on that acceptance. Check the bound run, current attempt, Archive phase, call, child and acceptance key before the fixture move.

The existing explicit close's nonzero exit establishes its command failure. A recognized legacy procfs `readlink` denial or the machine diagnostic `Linux process coverage incomplete: pid=<n> operation=<cwd|fd-list|fd-link|fd-table> code=<errno|unknown>` can supply optional context for a failed operation. Match the fixed prefix and allowlisted fields and discard the PID and any suffix. A diagnostic string never changes the wait or triggers a command. Process ownership, liveness and relationship to the checkout remain unavailable from that denial.

### Capture evidence before teardown

At the decision point, freeze the primary failure, expected outcome and matched observations. Reuse complete fixture trace records, bounded Workflows history reads and the existing read-only saved fixture record as needed. Verification of a link during the wait uses the remaining original deadline. Optional evidence cannot replace a known blocker if a lookup fails. Loop `status` can reconcile archive or cancellation, so it is outside the evidence path. Capture subprocess stdout and stderr during setup, including fixture `git init`, and during history reads so raw evidence reaches neither CLI stream.

After teardown, emit a small allowlisted summary with the case, named wait or command, expected outcome, observed phase and stock status, hold, failure source and category, and cleanup. For Linux evidence, emit only the recognized operation and code. Label inconclusive or missing coverage as unavailable. Keep observations following the failure boundary out of the frozen summary. Replace the raw trace and log fallback and uncaught diagnostic traceback for these cases. Preserve nonzero exit and signal behavior.

## Risks / Trade-offs

- Reports can arrive during an append or out of order. Use the complete prefix to identify blockers and check for proven successors. Require a complete trace for success because the unseen tail could contain a conflicting binding. Allow an append to finish within the original deadline. Fail if the trace exceeds the read limit.
- Record the current operation before it starts and retain the last verified progress across an unreadable poll. This keeps a failed fixture move distinct from waiting for Archive escalation.
- History may be unavailable or truncated. Attribute only proven relationships and preserve a known primary failure if optional evidence fails.
- The harness hypothesis is that both reports were available to their waits before expiry and the phase/status filter hid them. Offline replays verify that behavior. An ordinary hosted run where the report arrives only after expiry, or a successor already proves progress when the blocker is observed, would disprove that explanation for that run.
