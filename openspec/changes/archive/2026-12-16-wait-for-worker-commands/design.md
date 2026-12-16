# Design

## Context

See proposal.md, Why, for the incident. Two existing pieces matter here:

- `src/workflow.ts` builds one shared instruction block for every worker. Its line "Run commands in the foreground. Report any uncertain process." is the only rule about commands. Stock Workflows gives a worker no later turn. When a turn ends without `bb_workflow_result`, stock sends at most two corrective turns and then fails the call.
- The phase handler in `src/loop.ts` already returns `{ accepted: false, correction }` from `opened` when a worker must repeat a step in the same call. Settlement already lists a worker's background tasks through `bb.sdk.threads.experimental_backgroundTasks.list({ threadId })` in `checkBackgroundTasks`. The shared test harness exposes that call through `hooks.backgroundTasks`.

## Goals / Non-Goals

**Goals:**
- A worker that starts long checks finishes them and submits one result for the call, so no automatic retry is spent.
- Loop catches a result submitted while the worker's own BB background tasks are still running, whatever the prompt said.

**Non-Goals:**
- Stopping or killing worker tasks from Loop. Task control stays with the worker and the owner, as it does in settlement.
- Detecting the turn ending itself. Stock owns turn handling. The prompt rule is the only lever there.
- Changing settlement, retry routing or the `processes` field. A recorded host process is still reported through a blocked result's `processes`.

## Decisions

**1. A separate prompt rule line for non-Archive stages, next to the foreground line.** The rule says: never end a turn before submitting the workflow result; split a command that will not fit the foreground limit, or wait for it inside the call; stop a command you cannot wait for, then report blocked and name it; on a `result` correction, follow it and submit again. It is its own line in the worker block, added for every stage except Archive, so Review, Revise, Apply, Repair and Verify all get it. Repair is an Apply-stage call with its own action name and gets it too. The shared foreground line is unchanged and still reaches every stage. Archive, including its reconcile Inspect action, does not get the new line: its instructions forward the observe result without calling the phase `result` and end the call without relaunching the helper, so parts of the rule would conflict with them. *Alternative:* add it only to Apply, Repair and Verify, which run tests. Rejected, because Review also runs agreed checks and the text is short.

**2. The guard runs in the `result` handler before anything is recorded.** After the clearance check confirms the calling worker owns the live call, and before `checkVerdict`, Loop lists the background tasks of the calling thread. If any are live, it returns `{ accepted: false, correction: { action: "result", tasks: [{ id, description }], instruction } }` and does not touch the handoff record. Placing it first means a refused attempt never reaches verdict checks, drift checks, retry decisions or the native Review assessment. *Alternative:* accept the result but hold it until the tasks settle. Rejected, because the verdict would already describe an unfinished check.

**3. Every result kind is checked, blocked included.** The incident's premature result was a blocked one. Exempting blocked results would leave that hole open. A worker that truly cannot finish stops its tasks first. Its blocked result is then accepted and routed by the existing rules.

**4. Every live background task of the calling thread counts.** That includes commands, background agents and other task types BB lists. Settlement already treats any of them as unsettled writer activity, so a result submitted while one runs would only defer the problem to settlement. *Alternative:* check only `local_bash` tasks. Rejected, because a background agent still editing files is just as unfinished.

**5. Fail open when listing fails.** If the task listing throws or returns an incomplete list, Loop accepts the result unchanged. Settlement already fails closed on the same listing before it releases the checkout, so safety does not depend on this check. Failing closed here would turn a flaky listing into failed calls and spent retries, which is the cost this change removes. *Alternative:* refuse on listing failure. Rejected for that reason.

**6. Reuse the listing code.** The validation in `checkBackgroundTasks` (array shape, string IDs, unique IDs) moves into a small helper that returns the task list or throws. Settlement keeps its current diagnostics, and the guard uses the helper. No new SDK surface.

**7. Docs.** `docs/reference/phases.md` describes the refusal and links both new requirements, which keeps the docs test's requirement-link check passing. `CONTRIBUTING.md` Verification adds that the stock matrix can run one `--case` at a time in the foreground. `npm run test:stock -- --help` lists the cases.

## Risks / Trade-offs

- [A task the worker cannot stop keeps every result refused] → The worker ends the call without a result. Stock fails it after its corrective turns, and the existing failed-call retry waits for settlement under the 10-minute rule. That is no worse than today.
- [A provider shows a finished command as live for a moment] → The correction tells the worker to wait and submit again, so a short lag costs one extra call to `result`, not a retry.
- [Workers ignore the prompt rule and end the turn anyway] → The guard does not prevent that. It only applies when the worker calls `result`, as the incident's worker did in its corrective turn. That still turns a would-be retry into a wait.

## Migration Plan

None. The plugin has not been released. Results already recorded are unaffected, and there are no new persisted fields.
