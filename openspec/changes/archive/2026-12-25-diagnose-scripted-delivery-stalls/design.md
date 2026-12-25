# Handling a stalled completion in a scripted trial

## Context

The [proposal](proposal.md) describes the hosted failure. The runner saved a local report, but the job log exposed only its status and temporary path. A 180-second wait plus setup and teardown could explain the elapsed time. The original failing step within the trial is unknown.

Controlled probes exercised the coordinator harness, replayed its responses through the scripted parent and fed the resulting events to the revision driver. With a stable idle worker, two overlapping advances produced one successor. With a finishing worker, a failed process scan or a worker archived between inventory reads, both advances could return without dispatch. The parent ended its turn and the driver waited for Apply to accept a revision that could never arrive. After the condition cleared, status alone dispatched nothing. A separate advance of the original completion ID dispatched once.

A second probe supplied an injected duplicate without the genuine Apply report. That wait also expired. These reproductions establish distinct ways to stall. They cannot identify the historical trigger.

## Goals / Non-Goals

Give contributors a precise account of the last successful step, preserve genuine notification evidence and exercise the same parent behavior that operators rely on. Keep the existing one-phase runs, coordinator ownership of transitions, independent gates and checkout protections. This change introduces no background dispatcher, new production state, general retry policy or longer timeout.

## Decisions

### Keep settlement authority in Loop

The coordinator checks live and archived workers separately. Seeing a worker in both lists means the inventory changed during inspection. Deduplicating those entries cannot establish whether another worker was missed. Preserve the refusal and the claim. A later explicit advance must prove settlement again. A new automatic inventory scan would need evidence from ordinary runs that this specific conflict warrants a separate product change.

### Set a deadline before work can start

Activate this behavior only from the scripted greeting, brief delivery and revision drivers. Other consumers of `tests/fixtures/agent.mjs` rely on the existing replay records, owner prompts and deliberately blocked outcomes. Keep their behavior intact.

Today each Python `until` starts a fresh timeout. Review can finish while the driver still waits for the submission file. Apply can finish as soon as the driver releases its reply. Starting a timer at the next wait misses both races.

Use the configured timeout once per uninterrupted stretch of delivery. Before spawning the parent, releasing a worker hold or sending an owner instruction, Python atomically publishes the cutoff in the private fixture directory. Keep that cutoff across observation-only waits, each with its own diagnostic name. For example, submission and initial Apply acceptance now share one budget.

Python enforces elapsed time with a monotonic clock. For the local ACP process, publish an absolute expiry in epoch milliseconds and pin the remaining interval on first handling. Cap sleep and CLI execution by the remaining budget. A matching `settling.since` further caps rechecks at ten minutes from stock completion. Never extend the cutoff on a later receipt. Stop on missing or expired timing evidence. On timeout, terminate and reap outstanding CLI processes, record uncertain results and never resend a timed-out command.

### Resolve a notice once in the parent

Follow `skills/openspec-loop/SKILL.md`. The ACP parent alone calls `advance` on the notified ID. Python driving it would hide a missing BB wake-up. Preserve one initial call for greeting and brief delivery, and the concurrent pair for revision. Collect all bounded outcomes, including nonzero exits and malformed output. The current `Promise.all` can lose a sibling's success when one call fails. Keep individual observations separate from one final report per notice.

| Evidence for the same transition, in priority order | Parent and driver behavior |
| --- | --- |
| Released, confirmed Archive or proven successor | Stop rechecking. Retain any sibling error for diagnosis. Require the expected Archive run for closeout. Verify the successor's handoff and stock `resumedFromRunId` before crediting the transition. |
| Changed or pending binding without proof | Stop rechecking the old ID. A different ID alone proves no direct successor. Check passive history for the existing binding within budget. Never resubmit or advance a newer run from this notice. |
| Unresolved `settlement`, inspection, command failure or ambiguous evidence | Report once and stop. A second settlement check inside Loop's resume path can fail with a nonzero exit. Preserve the command failure category without parsing stderr. |
| Current unanswered decision | Follow the owner control below. A lost Apply reply can leave stock marked failed alongside a valid saved decision. |
| Only matching `settling` progress on the current completed run | Wait briefly and recheck serially with the original ID within both limits. A held confirmed archive still needs release. |
| Other outcome | Report it and stop. Never infer release, dispatch or permission to resume. |

The initial injected Apply replay happens while Python holds the very reply needed for settlement. Each tagged replay carries its own acknowledgement cutoff, set before sending. Use it for both the driver's wait and the fixture's single batch, even after the delivery cutoff expires. Leave the delivery cutoff unchanged. If the replay cutoff is missing or expired, report a control timing failure without launching a call. Otherwise return the batch result immediately, even for `settling`. Never poll, authorize owner input or complete the trial from a control.

Before each wait predicate, check for final failures on the trial parent's unresolved transitions, including predecessors. A blocked Review must interrupt a wait for Apply acceptance. Ignore injected observations and stale blockers superseded by a proven successor. Use the existing fixture events and consult passive stock history when lineage is unclear.

### Bind the owner control to one decision

Before sending a scripted answer, require a matching Workflows-origin completion request from BB and the genuine parent report. Reuse the origin check in `tests/bb_live_probe.py`. A prompt marker alone cannot establish origin. Include the expected handoff, run, attempt and decision in the revision control and check them against the current unanswered decision before acting. Preserve intervention counting.

Record one answer and follow the existing explicit resume path once. The decision report alone does not establish settlement. If resume is refused, surface the refusal with the answer recorded. Never replay it. An answer carried into a fresh attempt is history and must not suppress a valid settling recheck there.

### Preserve evidence at the failed wait

Freeze the named wait, last observed phase, stock status, failure category and event boundary before dropping holds. Bound further collection and keep later observations separate. Use BB events, fixture traces and stock history without invoking Loop status, which can reconcile archive and release claims.

- Correlate the Workflows request and input acceptance by request ID where available, including input accepted during an active turn. Record a fixture report separately from any evidence of reply delivery. The fixture logs before sending its ACP reply.
- Check successor binding independently of the receipt log. Use `observed`, `absent` after a complete read of the relevant interval, or `unavailable` for inconclusive evidence. Keep injected controls distinct.
- Record a known local cutoff or an elapsed Loop window only when timing evidence supports it. A free-text `settlement` field alone identifies a generic blocker. Do not infer the cause from a message or elapsed job time.

Append cleanup results after teardown. Preserve the first failure if a partial trace, history read or cleanup also fails. For trials reaching reporting, derive a compact summary from fixed keys and allowlisted values and emit it through the existing trial command used by `.github/verify.sh`. Keep the local report path out of the public summary. A terminated runner may never reach reporting.

## Risks / Trade-offs

- **Timing** — Sharing a cutoff can shorten the combined time available to adjacent observations. Exercise fast completion and near-expiry success with controlled clocks, plus a real hung CLI stub to verify cleanup.
- **Evidence** — A proven successor rules out a stall at that transition even if the receipt is missing. Compare this prediction against the next ordinary failure. The original trigger remains open.
- **Privacy** — Check both output streams with sensitive sentinels. Failed collection must never fall back to dumping raw events or exceptions.
