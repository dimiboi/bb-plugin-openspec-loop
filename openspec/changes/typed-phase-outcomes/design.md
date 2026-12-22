# Design

## Context

See `proposal.md` for the motivation. The current implementation mixes three different uses of deterministic code:

1. **Sound code-owned gates:** live-call identity (`assertLive` and `live` in `src/loop.ts`), workspace snapshots and fingerprints (`src/host-evidence.ts`), native OpenSpec assessment (`src/native-closeout.ts`), settlement (`releaseProof` in `src/loop.ts`), claims and archive holds (`src/handoffs.ts`).
2. **Brittle interpretation of model or upstream text:** receipt/Archive forwarding (`src/workflow.ts`, `acceptanceMismatch` in `src/loop.ts`), `processes` strings parsed by `/^pid:(\d+)(?:\s|$)/` in `checkProcesses`, worker-declared `roots`/`unrestricted` in `confirmWritable`, BB/provider error-message regexes in `src/worker-settlement.ts`, and private Markdown parsing in `normalizeCheckboxes` and `matchesPurposeSpacing`.
3. **Automatic behavior that multiplies paths:** infrastructure recovery and deferrals, background reconciliation mutation, retryable-block replacements, automatic plan revisions/reroute and the missing-exit exception.

The design below keeps class 1, replaces class 2, and deletes class 3. The normal model interaction becomes one phase assignment per stock run. Loop's saved acceptance is the authority for the next transition.

## Goals / Non-Goals

**Goals:**

- One outcome shape and one fixed transition table.
- No state transition from model prose, model-copied receipt, or upstream wording.
- No automatic/background work that can start a worker or change a handoff without an explicit owner/parent command.
- All permission, settlement, claim, archive-hold and native-validation gates remain code-owned.
- Typed worker inputs, with validation errors returned to the same worker in the same tool call.
- A small implementation surface that can be tested with focused coordinator tests and one ordinary delivery observation.

**Non-Goals:**

- Changing BB or forking the built-in Workflows plugin.
- Keeping compatibility with older handoff records or the old receipt protocol. Old loops are abandoned; no migration is added.
- Re-implementing BB's permission enforcement in Loop. Loop only refuses clearance when BB or the host exposes an unresolved/denied permission or an unusable path.
- Replacing stock Workflows with a Loop-owned scheduler. Stock still runs each phase worker.

## Decisions

### Decision 1: Three-destination outcome contract

The worker tool (`openspec_loop_phase`) accepts one result shape:

```ts
const prose = z.string().regex(/\S/);
const finding = z.object({
  location: prose,
  evidence: prose,
  expected: prose,
});

const destination = z.enum(["next", "iterate", "escalate"]);

export const verdict = z.object({
  destination,
  reason: prose,
  findings: z.array(finding).default([]),
  checks: z.array(z.string()).default([]),
});
```

The fields `reason`, `findings` and `checks` are opaque payload to Loop. They are persisted in `latest.result` and `acceptances`, sent verbatim in begin clearance, and exposed verbatim to the parent on `escalate`. Loop never reads their wording for a decision.

Validation rules in `checkVerdict(phase, result)`:

- `destination` must be in the phase's allowed set.
- Review and Verify: `next` requires zero findings; `iterate` requires one or more findings.
- Revise and Apply: only `next` and `escalate` are allowed. `iterate` is a validation error.
- Archive: the worker cannot submit a successful result. It runs the helper and calls `observe`; the only model-side terminal result is an escalation/block.

### Decision 2: Fixed transition table

| Current phase | `next` | `iterate` | `escalate` |
|---|---|---|---|
| Review (checker) | Apply | Revise; Revise `next` returns to Review | End run, payload to parent |
| Revise (writer) | Review | Invalid | End run, payload to parent |
| Apply (writer/repair) | Verify | Invalid | End run, payload to parent |
| Verify (checker) | Archive | Apply repair; Apply `next` returns to Verify | End run, payload to parent |
| Archive (terminal) | Loop-only closeout after disk observation and settlement | Invalid | End run, payload to parent |

`iterate` means different things for the two roles:

- **Checker `iterate`:** "Do not accept my result; send my findings to the fixed corrective writer, then re-check me." Review -> Revise -> Review; Verify -> Apply (repair) -> Verify.
- **Writer `iterate`:** rejected. A writer either finished (`next`) or needs the parent (`escalate`). "Advance to my checker and return on findings" is just `next`; "give me another automatic replacement" is the deleted retryable-block behavior.

No model names a phase. The destination and the table alone choose the target.

### Decision 3: One phase per stock run and Loop-owned continuation

The inline workflow in `src/workflow.ts` is reduced to one `phase()` and one `agent()` for the phase in `args`. It no longer:

- validates a receipt pattern,
- decodes `kind`, `retryable`, `reroute` or `stop` from a receipt,
- loops over checker rounds in the script,
- receives or forwards an Archive observation object,
- asks the model to pass a Loop-generated object to `bb_workflow_result`.

The parent receives the BB completion notice and runs:

```sh
bb openspec-loop advance <completed-run-id> --json
```

`advanceRun()` (`src/loop.ts`) verifies the exact terminal run and reservation, reads Loop's saved acceptance for the last call in that run, applies the transition table, and starts or reports the fixed next phase. `Submission.entry` and `historicalArgs.entry` carry the five fixed phases (`review`, `revise`, `apply`, `verify`, `archive`) instead of the old pipeline entry names.

Authority changes:

- Delete `receiptSchema`, `receiptPattern`, `decode()` and `valid()` in `src/workflow.ts`.
- Delete `routingFields`, `phaseReceipt`, `acceptanceMismatch` and receipt-based predecessor checks in `src/loop.ts`.
- Keep `assertLive()`, `matches()` and the reservation identity checks. A saved acceptance is usable only for the exact run, call, worker and phase Loop accepted.
- `Record.latest` / `acceptances` remain the only authority for what happened. A model's stock result is diagnostic only and never grants or denies clearance.
- Repeated `advance` calls for the same run are idempotent. A delayed notice cannot advance a newer run.

**Alternative considered:** keep one long multi-phase stock run and have the model return the simple destination enum to stock. That still puts a model copy in the routing path and makes a model mistake break a valid multi-phase run. One phase per run removes that dependency without a BB change. If BB later exposes direct tool-result binding, the same transition table can be reused and only the run wrapper changes.

### Decision 4: Delete the automatic-behavior layer first

The following paths only start or pre-authorize additional work; none confirms an archive or releases a claim. Removing them leaves the handoff pending with claims held.

1. **Automatic infrastructure recovery and deferrals**
   - `recoveryDelays`, `RecoveryState` scheduled/exhausted and budget/next display in `src/recovery-summary.ts`
   - `Submission.recovery`, `Record.recoveryBudget`, `RunStep` deferral fields in `src/handoffs.ts`
   - `recoveryRefusal`, `refuseRecovery`, `recoveryEligibility`, `recover` in `src/loop.ts`
   - `recoveryFailure`, `syncDeferral`, recovery branches in `report`/`advanceRun`, recovery submission reason
2. **Background mutation**
   - `registerBackground` and its service/schedule/settled-event triggers in `server.ts`
   - `reconcile`, `reconcilePass`, `reconcileOne`, `noteReconciliation` and `Record.reconciliation` in `src/loop.ts` / `src/handoffs.ts`
3. **Retryable-block replacements**
   - `verdict.retryable`, `retryWindow`, `retryGate`, `recordFailedRetry`, retry recognition in `live`/`retriedCall`, retry dispatch steps, and the one-fresh-replacement branch in `src/workflow.ts`
4. **Automatic plan revisions and reroute**
   - `autoRevisionLimit`, `Record.autoRevisions`, `OwnerDecision.automatic`, automatic `recordRevision`, `reroutedStop`, automatic `requireScopeAnswer`, `reroute` receipt flags, and `rerouted()` in `src/workflow.ts`
   - `scopeChange()` stays as a code-owned veto: observed plan drift blocks progression and produces a parent/owner decision; it no longer auto-revises.
5. **Missing-exit exception**
   - `MissingExitException` and its record field, `missingExitWitness`, `checkExceptionHistory`, `missingExitEvidence`, `recordableMissingExit`, CLI approval flags and the exception branches in `assessVerifyRecovery`/`checkCommands`/`releaseProof`.

**Safety rationale:** removing these cannot release a checkout claim or archive hold because release still goes through `releaseProof()`, `checkProcesses()`, `checkWorkers()`, `checkCommands()` and `checkTerminals()`. A bounded worker's failure now ends the run for explicit parent action instead of launching a replacement.

### Decision 5: Typed process and permission inputs

- `phaseInput.processes` becomes:

  ```ts
  z.array(z.object({
    pid: z.number().int().min(2),
    label: z.string().optional(),
  })).optional()
  ```

- Reject malformed process entries in `phaseStep()` before saving any acceptance. The worker resubmits in the same call.
- Store typed process objects. Format status text with `"pid:" + pid + (label ? " " + label : "")`; `checkProcesses()` never parses a string.
- Host-observed process and terminal state (`src/host-detached.ts`, `checkTerminals`, `checkCommands`) is the settlement authority. Worker-reported processes are supplemental.
- Remove worker-supplied `roots`/`unrestricted` as a permission grant. Validate clearance against BB's effective permission state or host observations; never skip a check because the worker says `unrestricted: true`. If a host path is unavailable, refuse clearance with a concrete path error; do not ask the worker to assert a policy.

### Decision 6: Structured upstream evidence instead of diagnostic prose

- Use structured BB event fields for corrective-send ordinals, retry decisions, failed request/turn identity and call error codes.
- Use provider `errorInfo.httpStatusCode`, `providerCode`, `category` and `retryAfterMs` for display/classification; message text never turns an unknown failure into a retry or recovery.
- Delete automatic infrastructure recovery, so no failure message can trigger a launch.
- `UnknownRun`, resume rejection and `ownerState` use machine error codes or SDK fields (for example the thread-not-found code/state) rather than exact message strings.
- Where a structured field is unavailable, report the evidence as unavailable and keep the hold; do not convert wording into a positive or negative proof.

### Decision 7: OpenSpec owns plan and archive parsing

- Use OpenSpec's typed task list from `openspec instructions apply --change ... --json` (`done`, `sourcePath`, `line`, `description`) for `completedTasks` and plan meaning instead of `normalizeCheckboxes()`'s Lezer/regex interpretation in `src/host-evidence.ts`.
- A real plan meaning change still triggers `scopeChange()` as a veto and creates a parent/owner decision; it does not auto-route to Revise.
- Replace `matchesPurposeSpacing()`'s single-newline special case in `src/native-closeout.ts` with one documented canonicalization applied identically to expected and observed archive content, or with an OpenSpec-owned semantic comparison. Any other difference remains `inspection` with both claims held.

### Decision 8: Code-owned vetoes vs. over-coverage

**Keep as code-owned vetoes:**

- Destination enum and per-phase allowed destinations; same-call validation errors.
- Live worker/call/phase identity and reservation matching (`assertLive`, `live`, `matches`).
- Workspace before/after fingerprints; Review and Verify are read-only; reviewed/applied/verified snapshots must match.
- Native strict validation and archive assessment; Verify `next` cannot skip native assessment; Archive needs fresh verified input and disk observation.
- Pending owner decisions block non-escalation phases.
- Checker round cap (8) and unchanged-fingerprint-after-repair stop.
- Native BB permission pending/denied blocks clearance.
- Claims, archive holds, quarantine, stop/cancellation, and settlement before release.
- Plan drift (`scopeChange`) blocks progression and escalates to a human/parent decision.

**Remove as over-coverage, not safety:**

- Parsing BB/Workflows/provider error text to retry or auto-recover.
- Trusting a worker's `retryable: true` to start a replacement worker.
- Automatically revising the plan from a model-requested `planRevision` or automatic reroute.
- Trusting a worker's `unrestricted: true` or root list as permission proof.
- Requiring the worker to echo a Loop receipt or Archive result verbatim.
- Re-parsing model-written Markdown checkboxes or `## Purpose` whitespace in Loop.

## Risks / Trade-offs

- **[More stock runs and parent turns]** Each phase is a new stock run and a completion notice/`advance`. Mitigation: keep `advance` idempotent and cheap; the fixed table returns the next phase in one command.
- **[Loss of automatic recovery]** Transient provider outages now leave the handoff pending for explicit resume. Mitigation: status reports the exact stock failure and the explicit resume command; no claims are lost.
- **[Loss of retryable replacements]** A blocked worker ends the run instead of getting a fresh worker. Mitigation: the owner/parent can explicitly resume after reading the block; the payload is preserved.
- **[Losing the missing-exit escape hatch]** A truly missing command exit can keep a checkout held until independent evidence arrives or the owner closes the handoff. Mitigation: keep worker/terminal/process and detached-process observation; never release on an unproven exit.
- **[Script changes and existing fixtures]** Many workflow fixtures encode receipts, automatic revisions and retries. Mitigation: update focused coordinator tests first, then the packaged integration cases as required by the project verification section.
- **[Archive formatting]** Removing `matchesPurposeSpacing()` may turn a previously accepted benign difference into inspection. Mitigation: reproduce the exact stock formatting difference during implementation and canonicalize both sides with the same documented rule; if any doubt remains, keep the holds.

## Migration Plan

No compatibility layer is added. Old handoffs and archived records remain inspectable through their saved fields, but removed fields (`recoveryBudget`, `autoRevisions`, `missingExitException`, automatic revision/dispatch state) are not interpreted for new transitions. Open old-protocol handoffs are abandoned/closed by their owners; new deliveries use the three-destination schema.
