# Design

## Context

Each Loop attempt is one stock Workflows run that executes the script in `src/workflow.ts`. Phases run in this order: Review and Revise, then Apply, Verify and Archive. Workers report through `openspec_loop_phase result`. Loop accepts a verdict, records any owner decision, and the worker forwards the accepted verdict to stock.

Any of the following ends the run, and only an owner resume starts the next attempt:
- a blocked verdict;
- a failed call, which fails the whole run;
- findings from a direct Verify (`args.entry === "verify"`).

On resume, Loop passes only the latest accepted result as `args.prior` (`src/loop.ts:1363`). Inside a run, each call sees only its immediate predecessor's result. Status reports any unsettled worker as a settlement blocker, including one that is only finishing the turn in which it reported (`src/loop.ts:844`, `src/worker-settlement.ts:145`).

See [proposal.md](proposal.md#why) for the stops this causes.

## Goals / Non-Goals

**Goals:**
- Resolve routine hiccups inside the attempt or the handoff, using existing settlement and clearance checks.
- Give every recovery step a fixed limit and record it, so that each owner question is either a real decision or a repeated failure.

**Non-Goals:**
- Changing who decides plan changes (`review-approves-in-brief-revisions`).
- Switching model or provider after a refusal.
- Running a plan's workflow follow-up after archive.
- Reintroducing batched runs.

## Decisions

### Retries live in the workflow script, gated by Loop clearance

`call()` in `src/workflow.ts` gets one retry per `call()` invocation, that is per step per round. A Repair in round 3 is a different invocation from an Apply retried in round 1 and has its own retry. `call()` retries only Review, Revise, Apply, Repair and Verify. Propose, Archive and reconcile Inspect calls are excluded: Archive's helper and native archive intent rules don't allow a fresh worker, and Propose records `created`. A regression shows a failed Archive call is not retried.
- **Failed call:** catch a failed `agent()` call and call the same stage once more.
- **First blocked result:** if the accepted verdict is a blocked result marked `retryable`, call the stage once more.

The retry's assignment text names the call it retries and carries the failure's stock error or the blocked report as prior evidence. That text is for the worker only. Loop never reads it, and the script has no stock call ID because `agent()` returns only a result or an error. Loop decides retry status itself from stock history, which `src/stock.ts` already reads for run and settlement checks. A call is a retry when the call just before it in the same run has the same phase and either failed or carries Loop's accepted `retryable` block. That earlier call is the retried call. Any `retryOf` a worker presents is only checked against this and never trusted. A worker that omits or changes it changes nothing.

Loop marks a blocked verdict `retryable` when the following hold:
- it comes from Apply, Repair or Verify;
- its call is not a retry by the history rule above;
- Loop's effective decision state at acceptance is clear: no pending decision on the handoff (`pendingApplyDecision`), no detected drift, and the worker requests no `planRevision`.

A block that Loop itself forces or attaches from a pending decision or from drift keeps the existing decision route and is never `retryable`. For example, a re-begin in the same Apply call may already have recorded a `planRevision` decision, and Loop forces `blocked` from it at result time. A retry there would fail clearance anyway, because the canonical scenario "Apply retries while a decision is outstanding" denies that begin.

A block from a call that is a retry is final and marks nothing `retryable`. The decision it records is chosen in this order, with both reports as evidence:
1. the retry's own requested decision;
2. else the first block's requested decision, kept from the first block's accepted report;
3. else none: no decision is recorded and the attempt stops as a transient block does today.

A pending or drift decision, when present, still takes precedence as today. The first block's requested decision is therefore not lost when the retry blocks without one.

A retry call can also fail in stock instead of blocking: a crash, a refusal or an invalid result after stock's corrective retries, with no result for Loop to accept. The script cannot record a decision then, so Loop records it when it reads the terminal run. When owner status or resume reads a failed run whose last failed call is a retry by the history rule, and the retried call carries an accepted `retryable` block, Loop records the first block's requested decision, if any. The evidence is the first block's report and the retry's stock error. Loop records it once per retried call, so repeat status reads change nothing. It does this from the saved first-block report, independently of the settlement proof, so the decision appears even while the checkout claim waits for settlement. With no requested decision, the attempt stops as a failed retry does today. Either way Loop starts no further automatic retry. This keeps the risk note true: a block that needs new authority still reaches the owner, whether its retry blocks or fails. The verdict schema gains an optional boolean `retryable`, set only by Loop.

For a retry call, the settlement proof, the 10-minute window anchor and the automatic-step record all use the retried stock call found this way.

Loop grants clearance to a retry call only after it proves the earlier call's worker settled. It reuses the settlement check that resume uses. The settling window for a retry is 10 minutes from the earlier call's terminal time: stock's end time for a failed call, and the time Loop accepted the verdict for a blocked one. Clearance is a single begin RPC with three outcomes: while the earlier worker is unsettled and the window is open, begin returns `pending`; the worker waits read-only and calls begin again. When settlement is proven, begin grants clearance. When the window passes, begin denies clearance and the worker reports blocked, which ends the attempt. A blocked worker is usually still finishing the turn in which it forwarded the result, so `pending` is the normal path. This keeps the existing rule that no new writer starts while an earlier one may still be live. A regression has the earlier worker settle inside the window and the retry cleared.

Retrying inside the script avoids a new run and a parent wake. The alternative, Loop automatically resuming after a failed run, needs a new kind of non-owner resume and costs a full run.

Stock already confirms that a failed call can be caught. Its workflow reference says each `agent()` call retries transient provider failures twice and then surfaces the error "to `parallel()`/`pipeline()` or the script". Stock's runtime test "treats synchronous capability throws as agent rejections" catches a rejected `agent()` with `try`/`catch` and then makes a second call in the same run. So the retry is a plain `try`/`catch` around `agent()` in `call()`, and no background-service fallback is needed.

Loop's retry adds to stock's own and does not repeat it. Stock retries transient provider failures inside the call, and replaces a crashed worker that no provider retry picked up. Loop's retry covers what stock surfaces after that: refusals, invalid results after stock's corrective retries, and failures stock does not retry. Stock fails a call without a replacement when provider retries are used up or no account can serve it. A fresh worker is expected to fail the same way there, so the second failure reaches the owner after one wasted call. Loop does not try to tell these errors apart by their message text.

A caught failed call stays `failed` in stock history inside a run that may still succeed. Stock never replays failed calls, so a later stock resume runs that call and everything after it live. Loop's history and settlement checks currently treat a failed call as the run's end. They must accept a failed call followed by its retry for the same assignment.

### Evidence record on the handoff

When Loop accepts a verdict, it stores the following under `evidence[phase]`:
- the attempt and call;
- the accepted result;
- the planning `meaning` and `full` fingerprints current at acceptance.

Keeping only the latest entry per phase bounds the record to at most six entries. Resume passes the record as `args.evidence`, and the script adds it to every prompt as "Accepted evidence record". At begin clearance, Loop marks each entry as matching or not matching the current fingerprints. Workers then know which evidence still applies without comparing digests themselves.

Calls within the same run receive entries accepted earlier in that run too: begin clearance returns the handoff's current record with match flags, so a Repair, re-Verify or retry after this attempt's accepted Apply sees that Apply. `args.evidence` covers only what was accepted before the run started.

The current `args.prior` remains the immediate predecessor's result. Review and Revise are told that results recorded only in this record are not missing evidence.

### Review checks the plan against Loop's own phase rules

The Review direction gains two checks, which are reported as normal findings:
- tasks that require Apply to edit planning artifacts beyond marking checkboxes;
- tracked tasks whose acceptance needs the change to be archived first.

The Propose and Revise directions state the same rules, so writers avoid these defects in the first place. This catches both late plan defects from the streamline handoff during Review, before any implementation. No code path changes; this is prompt text plus tests asserting it.

### Isolated live checks

The shared test-preparation text used by Apply, Repair and Verify gains one sentence. Workers do not install into or change the owner's running apps, installed plugins or user configuration. They use an isolated instance they start and stop themselves, or report blocked naming the check. The rule stays generic, because Loop runs in many projects. A project names its own isolated route in its own agent guidance, for example a disposable stock BB in this repository's `AGENTS.md`.

### Direct Verify findings continue to repair

`args.entry === "verify"` currently returns findings. Instead, it enters the same repair round as ordinary Verify: `assess("Verify", "Apply", …)` seeded with the first verdict. The round keeps the existing limit of eight rounds and the repeated-findings check. Archive still requires a fresh clean Verify.

This is more than a script change, because Loop enforces the Verify-only shape of a direct Verify attempt in four places (`src/loop.ts`):
- **Resume selection:** it picks phase models and skills only for Verify and Archive when entry is `verify`. It must also resolve the Apply skill and phase model, as Repair needs.
- **`live()`:** it rejects any call in a `verify` entry run that is not `['Verify','Archive'][index]`. It must accept Verify, Apply (repair), Verify … Archive, and a Verify retry.
- **Per-Verify checkpoint revalidation:** it reruns `verifyRetryCheckpoint` and `verifyRetryInputs` on every Verify begin, and those require the accepted Apply with no later accepted verdict. Revalidation applies only to the attempt's first Verify clearance, as the canonical "The first Verify requests clearance" scenario already says. Later calls get the ordinary predecessor checks.
- **`checkSettlementHistory`:** it rejects a run's ancestry as outside the Verify-only phase sequence. It must accept the same sequences, including after a reload.

Direct-Verify eligibility must also survive a failed retry. `verifyRetryCheckpoint` requires the call before the last to be the accepted Apply, and each intervening direct-Verify attempt to hold exactly one call. A run of Apply, Verify (failed), Verify retry (failed) must still qualify, so those checks treat a failed Verify followed by its retry as one failed Verify disposition.

Loop records this re-route as an automatic step of kind `verify-repair` when it grants clearance to the first repair call of a direct Verify attempt.

### Settling is progress

`workerLifecycle` distinguishes a turn that has started but has no terminal outcome from conflicting evidence. It throws a typed `Settling` error only in the first case.

The status settlement check also treats the following as settling, not as a blocker:
- an `active` worker with no background task;
- within 10 minutes of the stock run's `finishedAt`.

Status exposes `settling: { run, call, worker, since }` in place of `settlement` during that window. After the window, or on conflicting evidence, the existing blocker text applies unchanged. The parent skill reports settling as progress.

### Record of automatic steps

Loop appends `{ kind, reason, run, call, worker, at }` to `automatic` on the handoff when it grants clearance to a retry call (kinds `failed-call-retry` and `blocked-retry`) or to the first repair call that follows a direct Verify's findings (kind `verify-repair`).

Status shows the list as `automaticSteps`. The parent skill reports new entries as progress.

## Risks / Trade-offs

- **[A retry repeats a deterministic failure]** → One retry per `call()` invocation, then the owner sees both errors.
- **[Stock has already given up on capacity]** → When stock fails a call because provider retries are used up, Loop's retry fails the same way. That costs one call, and then the owner sees both errors.
- **[A provider refusal repeats]** → Same limit; switching models stays a non-goal.
- **[A fresh worker takes a riskier route to get around a block]** → The isolated-check rule and the existing scope rules apply. A block that needs new authority still reaches the owner on the second block.
- **[Evidence from an earlier attempt is stale]** → Each entry carries its input match. Verify still reruns all final checks on the final candidate.
- **[A genuinely stuck worker is hidden for up to 10 minutes]** → Conflicting evidence is reported immediately, and the window starts at the run's end, not at status time.
- **[Prompts grow with the evidence record]** → Latest entry per phase only.

## Migration Plan

- **New fields:** `evidence`, `automatic` and `retryable` are optional. Recorded handoffs without them read as having an empty record.
- **Pending handoffs:** they pick up the new script on their next resume. Their first record entry is seeded from `latest.result`.
- **Docs links:** the operator docs can link the new requirements only once archive has written them to the main spec, so the links are added in the archive follow-up (tasks.md, Workflow follow-up).
- **Rollback:** an older version ignores the new fields. A handoff mid-retry on rollback ends its attempt the old way, with an owner stop.
