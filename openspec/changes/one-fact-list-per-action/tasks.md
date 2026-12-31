# Tasks

Acceptance criteria:

- **AC1.** What is reserved, dispatched and cleared is unchanged. Every changed ordering has a harness test that asserts the saved row and the dispatch or grant count.
- **AC2.** Each launching action has one ordered list in `src/transition-policy.ts`, and each stage evaluates it within the limits in the design. `settled`, `reserve-ready`, `attached` and `clear-ready` are gone.
- **AC3.** Each caller maps facts to the forms in the design's refusal table, with the stated default.
- **AC4.** Each commit evaluates its whole action list on the fresh row, and the ignore-list contract cases pass unchanged throughout.
- **AC5.** `continuation` takes its decision term from the advance list's `decision` fact with the current attempt's clearing hold.
- **AC6.** An existing test assertion changes only where the design's section "Existing test assertions that change" names it. Any other change stops the work.
- **AC7.** Every remaining entry and every stage limit fails a test when removed.

Focused check (F), run after every task with the pinned Node first on `PATH`:
`node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/delegation.test.ts tests/phase-execution.test.ts tests/lifecycle.test.ts tests/workflow.test.ts tests/transition-policy.test.ts`

Each numbered group is one commit. Every task runs locally, so the change is archived before the branch is first pushed. Hosted results go in the pull request description.

## 1. Base

- [x] 1.1 Run F and `npm test` on the starting revision and record the pass counts. (AC6; F)

  Base on Linux with the pinned Node: F passed 836 of 836. `npm test` passed 1036 of 1056. The 20 failures are all in host, preflight, Git and process tests that the local sandbox limits.

## 2. Advance list

- [x] 2.1 Add harness tests to `tests/transition-policy.test.ts` for the advance orderings in the design's behaviour differences. Each asserts the saved row and the dispatch count. The parent cases also assert the returned form:
  - A delegated predecessor's worker is deleted during `progress`'s settlement.
  - The acceptance is superseded during `progress`'s settlement, and the parent's `advance` returns a report.

  Record that the second fails on the current code. (AC1; F)
- [x] 2.2 Replace the advance stage lists with the advance list and the stage limits of the design: `lookup` evaluates only `moved` and `closed`, and `progress` skips `denied` and `acceptance-changed`. `not-settled` applies on both paths. Remove the `settled` evaluation from `progress`, and pass the acceptance to the entry of `resume` and to `reserveAdvance`. Remove the `reserve-ready` evaluation from `resume`, and keep its settlement, `checkDelegation`, input and permission reads. (AC2; F)
- [x] 2.3 Give `progress`, `resume` and `reserveAdvance` the form maps and defaults of the refusal table. The reservation commit keeps today's form for the facts it reported before and uses the compare's conflict for the rest. (AC3, AC4; F, the reservation rows of the ignore-list contract)
- [x] 2.4 Replace the per-stage advance cases ("policy … lookup/progress/settled/resume/reserve-ready/reserve …") with one advance table and its stage-limit cases (`lookup`, and `progress` without `denied` or `acceptance-changed`). Break each fact on the captured row for both paths and expect the fact, or no refusal where the entry does not apply. Move the advance pairs of the two "tolerates" tests to the advance table, as the design lists. (AC6, AC7; `tests/transition-policy.test.ts`)

## 3. Dispatch list

- [x] 3.1 Add harness tests to `tests/transition-policy.test.ts`. Each asserts the saved row, the dispatch count and the returned form:
  - A second recoverer, whose fresh read already shows the first recoverer's dispatch, reports before qualification.
  - A parent recoverer whose fresh read at `launch` shows another recoverer's dispatch, which an inspection then quarantined, returns a report with state `held`. The saved quarantine stays, and there is one dispatch. Build it by reserving a parent advance whose launch gate refuses, expiring the lease and, from `hooks.version` during qualification, saving the other recoverer's dispatch and the quarantine. Record that it fails on the current code, which throws "Handoff … is quarantined (ambiguous-dispatch). Nothing is dispatched."
  - Recovery of a delegated reservation whose predecessor was deleted saves the delegation refusal as the attempt's diagnostic.
  - The same recovery keeps today's outcome when the launch gate refuses, and when the permission mode changed (`rejected`).

  The last two pin a stage limit and pass before and after. (AC1, AC7; F)
- [x] 3.2 Replace the dispatch stage lists with the dispatch list. `unbound`, `launch` and `submit` evaluate the shared entries, with `unbound` evaluating `lease` as recovering. `delegated-launch` evaluates the delegated entries. The dispatch commit evaluates the whole list and adds `dispatch-recorded`. Remove `unexpired`. (AC2; F)
- [x] 3.3 Delete the successor-grant and submission-reason checks from `checkDelegatedLaunch` and remove the `not-delegated` fact. Give `completeUnbound`, both `launch` functions, `checkDelegatedLaunch` and `dispatch` the form maps and defaults of the refusal table. (AC3, AC4; F, the dispatch rows of the ignore-list contract)
- [x] 3.4 Replace the per-stage dispatch cases with one dispatch table and its stage-limit cases: the delegated entries before `delegated-launch`, the shared entries at `delegated-launch`, and `acceptance-changed`, `decision`, the successor's `no-grant` and the current attempt's `denied` at every dispatch stage. Move the dispatch pairs of the "tolerates" tests as the design lists. (AC6, AC7; `tests/transition-policy.test.ts`)

## 4. Clear list

- [x] 4.1 Add harness tests to `tests/transition-policy.test.ts`:
  - The first begin of a delegated successor whose predecessor was deleted saves the same begin refusal, makes no grant, and reads no BB worker metadata for that begin.
  - After a delegated successor's clearance, deleting its predecessor's worker does not refuse the successor's `result`.

  Record that the first fails on the current code only in its read count. (AC1, AC7; F)
- [x] 4.2 Replace the clearance stage lists with the clear list. `live` evaluates the live-call entries for every phase call, and the clearance entries for a `begin` while the row records no clearance. It reports the former `attached` and clearance entries only after recording the worker's bound call. Remove the `attached` evaluation from the executor's `live` and the `clear-ready` evaluation from `phaseStep`, and keep their reads. `grantClearance` passes the call's attempt and phase and the proof's worker to the commit. (AC2; F)
- [x] 4.3 Give `live` and `grantClearance` the form maps and defaults of the refusal table. (AC3, AC4; F, the clearance rows of the ignore-list contract)
- [x] 4.4 Replace the per-stage clearance cases with one clear table and its stage-limit cases: the clearance entries outside a new clearance, and `decision`, the successor's `no-grant` and the current attempt's `denied` at `live` and the commit. Move the clearance pairs of the "tolerates" tests as the design lists, then delete both tests. Each pair that is still not evaluated is now pinned by its stage-limit case: `decision` for dispatch and clear, `acceptance-changed` for `delegated-launch` and dispatch, the successor's grant for dispatch and clear, and the current attempt's denial for dispatch and clear. (AC6, AC7; `tests/transition-policy.test.ts`)

## 5. Status projection

- [x] 5.1 Failing test first. In "the status projection reports the grant from its own terms", change "decision awaiting the owner" and "decision hold" to expect `suspended`, and add "hold the current attempt clears" expecting `granted`. Add a harness test: after a resume that adopts an interrupted baseline, status reports `granted` until the first clearance, and `granted` after it. Run F, and record that the two changed rows fail and the rest pass. (AC5, AC6; F)
- [x] 5.2 Build `continuation` from the advance list's categories, as in the design. Pass `args.interrupted.hold` as the clearing hold to the `decision` fact. (AC5; F)

## 6. Pin and verify

- [x] 6.1 Rerun the removal pass in a scratch copy. Remove each entry of the three lists, the trigger list and each stage limit in turn, and run F. Each removal must fail a named test. For a survivor, add a case to the action's table in the same commit. Record the table for the pull request description. (AC7; F)

  Result: all 74 entries (21 advance, 22 dispatch plus `dispatch-recorded`, 23 clear, 7 trigger) and all 66 path marks fail at least one test when removed. One stage limit (`progress` skipping `acceptance-changed`) and several call-site inputs survived the first pass. Four cases added to `tests/transition-policy.test.ts` pin them: the `progress` limit on both paths, `unbound`'s lease check, a repeated begin after a clearance, and the live call's attempt, phase and worker. Guards that nothing reachable depends on are listed in the table for the pull request description.
- [x] 6.2 Check the source map in `CONTRIBUTING.md`, the task table in `AGENTS.md` and "Safety and concurrency code" in `docs/design-principles.md` against the new module. Update only a statement that has become inaccurate. (`node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`)
- [x] 6.3 Run `bash .github/verify.sh checklist` and `openspec validate one-fact-list-per-action --strict`. Compare the failing tests with the base from 1.1, and confirm that the only edited existing assertions are those in the design's list. (AC1, AC6; checklist)

  Result on Linux with the pinned Node: F passed 1156 of 1156. `npm test` passed 1356 of 1376, and its 20 failures are the same tests that fail on the starting revision. Typecheck, the plugin types check, the archived-docs test, the plugin build and `openspec validate --all --strict` passed. The maps in `CONTRIBUTING.md`, `AGENTS.md` and `docs/design-principles.md` needed no change.
- [ ] 6.4 Archive the change with `openspec archive one-fact-list-per-action`, keeping `skip_specs`, and rerun `openspec validate --all --strict`. (`openspec validate --all --strict`)
