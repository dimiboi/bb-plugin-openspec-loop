# Design

## Context

See `proposal.md` for the motivation. The current implementation mixes three kinds of deterministic code:

1. **Sound code-owned gates:** live-call identity (`assertLive` and `live` in `src/loop.ts`), workspace snapshots and fingerprints (`src/host-evidence.ts`), native OpenSpec assessment (`src/native-closeout.ts`), settlement (`releaseProof` in `src/loop.ts`), and claims/archive holds (`src/handoffs.ts`).
2. **Brittle interpretation of model or upstream text:** receipt/Archive forwarding (`src/workflow.ts`, `acceptanceMismatch` in `src/loop.ts`), `processes` strings parsed by `/^pid:(\d+)(?:\s|$)/` in `checkProcesses`, worker-declared `roots`/`unrestricted` in `confirmWritable`, diagnostic-message regexes in `src/worker-settlement.ts`, and private Markdown parsing in `normalizeCheckboxes` and `matchesPurposeSpacing`.
3. **Automatic behavior that multiplies paths:** infrastructure recovery and deferrals, background reconciliation mutation, retryable-block replacements, automatic plan revisions/reroute, and the missing-exit exception.

This design keeps class 1, replaces class 2, and deletes class 3. A delivery is a sequence of one-phase stock runs; Loop's saved acceptance is the authority for the next transition.

## Goals / Non-Goals

**Goals:**

- One strict outcome shape and one fixed transition table.
- No state transition from model prose, a model-copied receipt, or upstream wording.
- No background mutation or automatic successor that starts work without an explicit owner/parent command.
- Preserve claim, checkout, archive-hold, settlement, native-validation and permission safety.
- Validate model-reported structured inputs before saving them and return errors to the same worker in the same call.
- Keep the change testable with focused coordinator tests and one ordinary delivery observation.

**Non-Goals:**

- Changing BB or forking the built-in Workflows plugin.
- Maintaining compatibility with older handoff records or the old receipt protocol. Old loops are abandoned; no migration is added.
- Re-implementing BB's permission enforcement in Loop. Loop checks the host paths it must read/write and observes BB's native permission interactions; BB's inherited policy enforces actual tool permissions.
- Replacing stock Workflows with a Loop-owned scheduler. Stock runs each one-phase worker.

## Decisions

### Decision 1: Strict three-destination outcome contract

The `openspec_loop_phase` result is:

```ts
const prose = z.string().regex(/\S/);
const finding = z.object({
  location: prose,
  evidence: prose,
  expected: prose,
});

const destination = z.enum(["next", "iterate", "escalate"]);

export const verdict = z.strictObject({
  destination,
  reason: prose,
  findings: z.array(finding).default([]),
  checks: z.array(z.string()).default([]),
});
```

Validation in `checkVerdict(phase, result)`:

- `destination` must be allowed for the live phase.
- Allowed destinations: Review and Verify: `next`, `iterate`, `escalate`; Revise and Apply: `next`, `escalate`; Archive result: `escalate` only.
- Every `next` result has zero findings.
- Review/Verify `iterate` has one or more findings.
- Revise/Apply `iterate` is an invalid destination and returns a validation error to the same worker.
- `reason`, `findings` and `checks` are opaque payload. Loop never reads their wording. The verdict and `phaseInput` are strict objects, so unknown fields (including removed `kind`, `evidence`, `roots`, `unrestricted`, `retryable` and `scope`) are rejected with a same-call validation error rather than silently stripped.
- Archive has no model success destination. Its helper/observe path is confirmed only by Loop's native disk observation and settlement proof.

Keep the existing `phaseInput.decision` schema (kind `routine`/`scope`/`permission`, question, evidence, consequence, `planRevision`) and allow it only with `destination: "escalate"`:

- `routine` or `scope` creates an `OwnerDecision` with an ID and original evidence; `answer` and `resume` deliver it. Material plan changes use `kind: "scope"` with `planRevision: true`.
- `permission` records the native permission blocker (and Loop checks native permission events); it does not create an answerable Loop decision.
- An `escalate` without `decision` is a terminal parent-facing report with no decision ID and no pending decision.

### Decision 2: Fixed transition table

| Current phase | `next` | `iterate` | `escalate` |
|---|---|---|---|
| Review (checker) | Apply | Revise; Revise `next` returns to Review | End run, payload to parent |
| Revise (writer) | Review | Invalid | End run, payload to parent |
| Apply (writer/repair) | Verify | Invalid | End run, payload to parent |
| Verify (checker) | Archive | Apply repair; Apply `next` returns to Verify | End run, payload to parent |
| Archive (terminal) | Loop-only closeout after disk observation and settlement | Invalid | End run, payload to parent |

`iterate` means:

- **Checker `iterate`:** “Do not accept my result; send my findings to the fixed corrective writer, then re-check me.” Review -> Revise -> Review; Verify -> Apply repair -> Verify.
- **Writer `iterate`:** rejected. A writer either completes (`next`) or needs the parent (`escalate`). “Advance to my checker and return on findings” is `next`; “give me another automatic replacement” is deleted.

No model names a phase. The destination and this table determine the target.

### Decision 3: One schema-less phase per stock run; Loop advances from saved acceptance

The inline workflow in `src/workflow.ts` is reduced to one `phase()` and one `agent()` for the phase named in `args`.

- Call `agent(prompt, options)` **without `schema`**. BB Workflows then returns the worker's final text and does not require `bb_workflow_result`. The script ignores the final text.
- Delete `receiptSchema`, `receiptPattern`, `decode`, `valid`, `archiveSchema`, `assess`, `rerouted`, and every `bb_workflow_result`/receipt instruction.
- Delete `routingFields`, `phaseReceipt`, `acceptanceMismatch` and receipt-based predecessor checks in `src/loop.ts`.
- Remove Archive `observe`'s `workflowResult` return. Archive worker runs the helper/observe path and ends; Loop status/advance confirms from disk.
- Keep `assertLive()`, `matches()` and reservation identity checks. A saved acceptance is usable only for the exact run, attempt, phase, call and worker Loop accepted.

On a completion notice the parent runs:

```sh
bb openspec-loop advance <completed-run-id> --json
```

`advanceRun()` uses this precedence:

1. If the completed run is an Archive run with an existing archive intent: `reconcileIntent()` first, while still reporting any saved escalation payload.
2. Report pending decisions, saved stops and blockers for the proposed destination without dispatch. An answered material revision permits Revise and independent Review until accepted. Native Review defects veto Apply but allow Review `iterate` to request repair. Failure to run the assessment stops both routes.
3. Find the current non-superseded saved acceptance in `r.acceptances` by exact `run === runId`, `attempt`, `phase`, `call` and `child` (matching the current `r.latest.acceptanceId ?? r.latest.call`). Never use `r.latest` alone and never select an older superseded entry. If missing, mismatched or invalid on re-validation: report and reserve nothing.
4. If the saved destination is `escalate`: record/report the terminal outcome and reserve nothing.
5. Otherwise apply the transition table, run the existing settlement and input-fingerprint gates, and reserve one successor for that fixed phase. Repeated or overlapping `advance` calls are idempotent through the continuation/predecessor checks.

Two state details must change:

- `Submission.entry` (and `historicalArgs.entry`) identifies the current phase (`review`, `revise`, `apply`, `verify`, `archive`). Direct Verify is a separate typed mode (`directVerify`/`verifyCheckpoint`), not the same thing as `entry === "verify"`.
- `resume()` must **not** delete `verified`, `assessed` or `checks` when the successor is Archive from Verify `next`. Preserve those three for that transition and clear them on every other successor. Do **not** clear `reviewed` or `applied` on successors; Apply and Verify require them. Verify-only checkpoint code is rewritten around the saved Apply acceptance in the release chain instead of assuming Apply and Verify share one run. `checkSettlementHistory`'s phase map must accept all five entries.

### Decision 4: Delete the automatic-behavior layer, keep replacement/clearance safety

Delete:

1. **Automatic infrastructure recovery and deferrals:** `recoveryDelays`, scheduled/exhausted recovery summary state, `Submission.recovery`, `Record.recoveryBudget`, deferral `RunStep` fields, `recoveryRefusal`, `refuseRecovery`, `recoveryEligibility`, `recover`, `recoveryFailure`, `syncDeferral`, recovery branches in `report`/`advanceRun`, and recovery status/closeout lines.
2. **Background mutation:** `registerBackground` in `server.ts`, `reconcile`, `reconcilePass`, `reconcileOne`, `noteReconciliation`, and `Record.reconciliation`.
3. **Retryable-block replacements:** `verdict.retryable`, `recordFailedRetry`, the one-fresh-replacement branch in `src/workflow.ts`, and Loop's authorization of a replacement from a worker's block.
4. **Automatic plan revisions and reroute:** `autoRevisionLimit`, `Record.autoRevisions`, `OwnerDecision.automatic`, automatic `recordRevision`, `reroutedStop`, automatic `requireScopeAnswer`, receipt `reroute` flags, and `rerouted()` in `src/workflow.ts`.
5. **Missing-exit exception:** `MissingExitException` and its record field, `missingExitWitness`, `checkExceptionHistory`, `missingExitEvidence`, `recordableMissingExit`, CLI approval flags, and exception branches in `checkCommands`/`releaseProof`.

Keep as code-owned clearance safety:

- Stock Workflows can still create a replacement worker or call after a failed turn. Before granting `begin` clearance to any call whose run has an earlier call of the same phase/step, a stock-attributed earlier worker in that run, or a failed turn, refuse clearance and grant no write authority unless the shared settlement proof covers those earlier calls/workers. The simple safe rule is unconditional refusal for explicit owner action after settlement. Preserve a regression test equivalent to the existing replacement-worker refusal tests.
- Keep a separate 10-minute `settlingWindow` for `settlingOf()`; do not share it with a deleted retry gate.
- Checker progress lifecycle: checker `next` clears its own progress; `iterate` increments it; Loop advances preserve it; explicit owner resume resets it.

### Decision 5: Typed process and host-path evidence; no worker permission bypass

- Replace `phaseInput.processes: z.array(z.string())` with:

  ```ts
  z.array(z.object({
    pid: z.number().int().min(2),
    label: z.string().optional(),
  })).optional()
  ```

- Allow `processes` only with `destination: "escalate"`. Validate before saving; malformed entries return an error to the same worker in the same call.
- Store typed entries and deduplicate by `(pid, label)`. Format `"pid:1234 label"` only for status.
- Remove `roots` and `unrestricted` from `phaseInput`, `hostContract.writable`, `host.ts`, and the worker prompt. With strict `phaseInput`, an old worker that still sends either field receives a validation error and no clearance.
- `confirmWritable()` becomes a host path accessibility check only: verify the pinned checkout and planning root exist, resolve exactly, and are accessible; an unavailable path is a terminal refusal naming that path, not a same-worker correction loop.
- Native BB permission events are checked for **every** phase result (not only an escalated/blocked result) and pending/denied interactions block clearance. BB's inherited permission policy remains the actual permission authority.
- Host-observed process and terminal state (`src/host-detached.ts`, `checkTerminals`, `checkCommands`) is the settlement authority; worker-reported process entries are supplemental.

### Decision 6: Upstream evidence — structured where available, pinned envelopes documented

The installed SDK exposes `ProviderErrorInfo.category`, `httpStatusCode` and `providerCode`; it does not expose `retryAfterMs`, a corrective-send ordinal, or a separate unknown-run/resume-rejection code.

- Drop `schema` from Loop workers, so Workflows corrective turns and `repairAttempts` should be zero. Replace `checkRepairs`/`correctiveOrdinal` ordinal parsing with the structured invariant: require `call.repairAttempts === 0` and zero Workflows `tell` requests for the worker. Any observed correction fails closed with a clear unavailable/unsupported evidence message.
- Delete `classifyFailure` and all automatic recovery consumers. Provider cause remains display/attribution only, using structured `errorInfo` when present.
- Keep exact message-envelope matches only where the SDK has no machine field and the check protects binding/settlement: `UnknownRun` (`src/stock.ts`), stock resume rejection (`src/stock.ts`), `ownerState` (`src/loop.ts`), and `failedCallTurn`'s `call.error` prefix/equality checks (`src/worker-settlement.ts`). Treat these as pinned supported-BB limitations with fail-closed behavior: an unrecognized envelope leaves the handoff/claims held and reports the diagnostic. Do not claim a reworded envelope preserves a decision.
- If a structured field is missing, report evidence as unavailable; never infer a retry, recovery or release from prose.

### Decision 7: OpenSpec owns plan and archive evidence

- Active snapshots use OpenSpec's structured `instructions apply` task output (`done`, `sourcePath`, `line`, `description`) for `completedTasks` and plan meaning instead of `normalizeCheckboxes()`'s Lezer/regex grammar.
- For archived snapshots (`snapshot(workspace, archivePath)` during `reconcile()`), OpenSpec has no active change to inspect. Either materialize the archived change into a temporary active workspace using the existing `withPlanCopy` pattern or, since `reconcile()` only consumes raw artifact/index/git evidence and not `meaning`/`completedTasks`, hash the archived bytes deterministically without invoking active-change commands. `snapshot()` gets an injectable command/task reader so archived, partial and synthetic tests remain deterministic.
- A real plan meaning change still triggers `scopeChange()` as a code-owned veto and creates a parent/owner decision; it does not auto-route to Revise.
- Replace `matchesPurposeSpacing()`'s single-newline special case with one documented canonicalization applied identically to expected and observed archive bytes. Because the saved intent stores only digests, `assessNative()` must compute and store both the exact and canonical expected digests from raw expected bytes at assessment time; `reconcile()` applies the same canonicalization to observed raw bytes and compares the canonical digests. A mismatch outside that canonicalization remains `inspection` with both claims held.

### Decision 8: Code-owned safety vetoes vs over-coverage

**Keep as code-owned vetoes:**

- Destination enum, per-phase allowed destination, strict unknown-field rejection, and same-call validation errors.
- Live worker/call/phase identity and reservation matching (`assertLive`, `live`, `matches`).
- Workspace before/after fingerprints; Review/Verify read-only; reviewed/applied/verified snapshots and successor-start freshness checks (not gated on `latest.attempt === args.attempt`).
- Native strict validation and archive assessment; Verify `next` cannot skip native assessment; Archive requires verified input, disk observation and settlement.
- Pending owner decisions block non-escalation clearance and `advance`.
- Checker round cap (8) and unchanged-fingerprint-after-repair stop.
- Native BB permission pending/denied blocks clearance for every result.
- Stock-created replacement clearance veto.
- Claims, archive holds, quarantine, stop/cancellation, settlement before release, and exact archive confirmation.
- Plan drift (`scopeChange`) blocks progression and escalates to a human/parent decision.

**Remove as over-coverage, not safety:**

- Parsing BB/Workflows/provider error text to retry or auto-recover.
- Trusting a worker's `retryable: true` to start a replacement.
- Automatic plan revision from a model `planRevision` request or reroute.
- Worker-supplied `roots`/`unrestricted` as permission proof.
- Requiring a worker to echo a Loop receipt or Archive observation verbatim.
- Re-parsing model-written Markdown checkboxes or `## Purpose` whitespace in Loop.

### Decision 9: Interrupted writer and Review scope

Remove the separate `scope`/`scopeReason` fields. Review `next` after an interrupted writer means the independent checker accepted the remaining work as in scope; Review must return `escalate` for uncertain or out-of-authority effects. Loop still independently applies the observed plan/main-spec `scopeChange()` veto, snapshots, and native assessment. Update the retained “Work stopped partway through edits” and “Reassessment is interrupted again” scenarios to match this judgment split rather than claiming a code-enforced `within-scope` field that no longer exists.

## Risks / Trade-offs

- **[More stock runs and parent turns]** One phase per run means a completion notice and `advance` between phases. Mitigation: make `advance` idempotent and cheap; the transition table returns the fixed next phase.
- **[More explicit owner action]** Failed calls, blocks and transient provider failures no longer auto-recover. Mitigation: status reports the exact stock failure and the explicit resume/advance command; claims remain held.
- **[No missing-exit escape hatch]** A genuinely missing command exit can keep a checkout held until independent evidence arrives or the owner closes the handoff. Mitigation: keep process/terminal/worker/detached-process observation; never release on unproven exit.
- **[Pinned upstream envelopes]** Unknown-run/resume-rejection/failed-turn settlement still depends on exact BB wording where the SDK has no code. Mitigation: fail closed, report the unsupported envelope, and keep these checks isolated to settlement/display, never automatic retry.
- **[Archive canonicalization]** Storing a canonical expected digest changes intent data. Mitigation: compute it only from raw bytes at assessment time and apply the same function to observed bytes; reject every other difference as inspection.
- **[Long per-phase chains]** A delivery can exceed 32 predecessor hops with 8 checker rounds plus writers and Archive, and stock retention can expire old runs. Mitigation: remove the fixed 32-hop cap or derive it from the chain, and document the retention consequence; history-free proof remains available for the documented owner paths.
- **[Large test/fixture rewrite]** Many fixtures encode receipts, multi-phase runs, automatic revisions and retries. Mitigation: rewrite focused coordinator tests first, then the packaged integration cases and docs/skill assertions.

## Migration Plan

No compatibility layer is added. Old handoffs and archived records remain inspectable through their saved fields, but removed fields (`recoveryBudget`, `autoRevisions`, `missingExitException`, automatic revision/dispatch state) are not interpreted for new transitions. Open old-protocol handoffs are abandoned/closed by their owners; new deliveries use the three-destination schema.
