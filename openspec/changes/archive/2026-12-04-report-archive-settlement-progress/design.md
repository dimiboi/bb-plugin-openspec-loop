# Design

## Context

Stock Workflows keeps the source and result schema for each assigned call. The same Archive worker must settle before owner status can use disk proof. Today its default `observe` response presents an advisory disk diagnostic as `inspection`, so the worker converts it to a stock `blocked` result even after a successful helper run. Owner reconciliation already checks settlement, observes disk, records the disposition, and checks settlement again before releasing a confirmed archive.

## Goals / Non-Goals

Keep the Archive progress protocol local to the inline Archive assignment and Loop's phase tool. Retain the current handoff storage format, host observation contract, authorization checks, and owner reconciliation sequence. Exercise packaged behavior in disposable BB instances using the repository's Node pin.

## Decisions

1. **Select the stock result contract per assignment.** Give Archive an enum of `awaiting-writer-settlement` and `blocked` within the existing structured result shape. The new Archive prompt requests `observe` with `archiveResult: true`, including when the clearance is observe-only. Loop checks the existing live call, clearance, and intent before providing a `workflowResult` with the waiting kind, empty `findings` and `checks`, and a nonblank explanation. The worker sends that field verbatim as the `bb_workflow_result` value. Stock can accept the first submission while Loop still awaits writer settlement. The existing worker schema and Loop phase `result` validator cover the other phases. Keep the early-observe `nextAction` correction for a worker that has yet to launch the helper.
2. **Use an explicit opt-in for in-flight compatibility.** An older call may read the current package after an upgrade. The packaged worker instructions follow the assignment's opt-in and retain the legacy path when the assignment does not opt in. Keep the existing tool response when the flag is absent. Any diagnostic accompanying the new result is advisory. The parent uses owner status for durable confirmation and inspection. The protocol is additive to the tool and status APIs, and existing runs keep their bound source identities.
3. **Carry helper errors through stock execution evidence.** A foreground helper that fails ends the worker call with the original available diagnostic and exit code or signal in a schema-valid `blocked` result, or an exact stock execution error. The worker has no reason to follow an early-observe correction after an actual helper failure. If intent was never recorded, the checkout stays held for the existing owner controls. If intent was recorded, status and resume follow the same observe-only path used after a lost response. An error and a later confirmed archive can coexist if the expected move completed. The parent attributes the error to the Archive call and takes the closeout disposition from settled evidence.
4. **Report from the durable handoff record.** Add `checkoutReleased`, derived from the exact handoff's closed flag. `disposition` and `outcome` record confirmation, while `settlement` gives the current blocker and existing stock call fields carry the worker result or error. The parent reports those facts on demand and on completion. The first settlement check gates a fresh host observation. A discrepancy records inspection and retains both claims. A match durably records the outcome and withholds new write clearance. The second settlement check gates release. If it finds renewed activity, later status keeps the confirmed outcome and can release after settlement. The boolean describes release of this handoff's claim. A different handoff can claim the checkout after release.

## Risks / Trade-offs

- An old stock schema rejects the waiting kind. Exercise new and legacy observation calls against their respective result shapes and keep both instructions consistent with the assignment.
- Disk can change after the worker reports. Verify the parent reports the fresh path, content or mode discrepancy with both holds still present, including when stock reports a successful execution.
- Disk proof and settlement can succeed at different times. Inject activity after proof commits and before release. Check both holds, durable confirmation, the blocker, and later release using the same outcome.
