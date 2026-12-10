# Tasks

## 1. Start without a brief or mode flag

- [x] 1.1 In `src/cli.ts`, change the start usage to `[<change>] [--store <id>] [--checkout <path>]`. Remove the `brief` and `from-existing-plan` options so strict parsing rejects them. Accept zero or one positional for `start`, and pass `change` only when given. Verify with CLI tests in `tests/workflow.test.ts`:
  - `start --brief x` and `start --from-existing-plan` fail, naming the option, with no host call;
  - `start` with two positionals prints usage;
  - `start` and `start <name>` reach `api.start`.
- [x] 1.2 In `src/handoffs.ts`, drop `brief` and `fromExistingPlan` from the request type used for new handoffs. Keep reading them on stored records. Have `sameOptions` compare `change` and `store` only, and have `records.create` store args without `brief` and with `entry: "review"`. Verify with harness regressions:
  - an exact replay and an alias replay return the same handoff;
  - a new start for a change whose open legacy record carries a brief returns that handoff through status instead of a parent conflict;
  - new args contain no `brief`.
- [x] 1.3 Make `change` optional in the intake input in `src/host-contract.ts`. In `resolveWorkspace` in `src/host-workspace.ts`, resolve an omitted name from `changes[].name` in the existing `openspec list --json` result. Use it when there is exactly one. Otherwise throw `No active change. Write the plan in the parent first.` for zero or `Several active changes: <names>. Name one.` for several. Return the resolved name with the identify result. Verify with `tests/preflight.test.ts` cases for zero, one and two active changes, including a store-selected root; assert the write-the-plan-first wording for zero and the listed names for two.
- [x] 1.4 In `start` in `src/loop.ts`, skip the pre-identify replay lookup when the request has no change. After identify, set `request.change` to the resolved name, then run the existing replay and conflict checks. Verify with harness regressions:
  - a bare start in a root with one change reserves that change;
  - a repeated bare start returns the same handoff;
  - a bare start with two active changes creates no reservation and reports both names;
  - a bare start with no active change creates no reservation and tells the owner to write the plan in the parent first.
- [x] 1.5 Route every non-identify intake through `admitPlan` in `host.ts`. Remove the `fromExistingPlan` and `allowExisting` branches from `resolveWorkspace` and `PreflightInput`, and stop forcing the flag in `src/native-closeout.ts`. A missing change directory reports `No active plan at <dir>. Write the plan in the parent first.`. Verify with `tests/preflight.test.ts` and `tests/native-closeout.test.ts`: admission of a ready plan passes, a missing change reports the new reason, and resume preflight still resolves an existing directory.
- [x] 1.6 Update `docs/reference/cli.md`, `docs/guides/start.md`, `docs/concepts.md`, `README.md` and `PLUGIN_OVERVIEW.md` for the new start form, the only-active-change rule and the refusal message. Remove every brief and `--from-existing-plan` example. Verify with `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` and `grep -rn -- '--brief\|from-existing-plan' docs README.md PLUGIN_OVERVIEW.md` returning nothing.

## 2. Remove the Propose phase

- [x] 2.1 Remove `Propose` from `src/phases.ts`, `src/phase-skills.ts`, the workflow `meta.phases`, the `skills` map and `directions` in `src/workflow.ts`, and the worker phase enum in `src/loop.ts`. Also remove the script's `entry === "propose"` branch and the `existingProposal` prompt text. Verify with `npm run typecheck` and prompt assertions in `tests/workflow.test.ts` that no assignment mentions Propose.
- [x] 2.2 In `src/loop.ts`, remove the `created` action, the Propose begin and result branches, and the `proposalComplete` write. Remove the start-time phase filter based on `fromExistingPlan`. Remove the Propose exclusion in `confirmWorkflows` in `src/host-workspace.ts`, since no Propose skill is required now. Verify with harness regressions:
  - a provider without `openspec-propose` can start;
  - a worker reporting phase `Propose` is rejected by the phase operation schema.
- [x] 2.3 Change the resume entry selection per design decision 5:
  - `review` when the record has `admitted`, `reviewed` or `proposalComplete`;
  - otherwise refuse with the close instruction for that handoff, creating no reservation.

  Keep the `proposed` ownership check in `resumeIdentity`. Verify with harness regressions that build legacy records directly:
  - a record with `proposed` and no `proposalComplete` is refused, with zero stock submissions;
  - a record with `proposalComplete` and no `admitted` resumes at Review;
  - status and close of both work.
- [x] 2.4 Before parsing a frozen `args.phaseModels` on resume, drop a `Propose` key. Change the `saveInput` message to "all five". Verify with regressions:
  - in `tests/workflow.test.ts`, resume of a legacy record whose frozen selections include `Propose`;
  - in `tests/phase-preferences.test.ts`, saved `phase-worker:Propose` and project-scoped Propose keys are ignored by `readSettings` and `resolvedPreferences`, and saving all phases writes five keys.
- [x] 2.5 Update `docs/reference/phases.md`, `docs/reference/status.md`, `docs/guides/review-repair-resume.md` and the phase list in `docs/guides/start.md`. Cover the removed Propose phase, the five settings rows and the legacy resume refusal. Verify with the docs test.

## 3. Review measures the plan, not a brief

- [x] 3.1 In `src/workflow.ts`, change the Review direction to check the plan against the applicable canonical requirements and scenarios and for consistency among its artifacts. In `scopeCriteria`, remove the brief sentences and the brief clause, and add "Owner constraints count only where the approved plan or a recorded owner answer states them." Verify with prompt assertions that Review and Revise prompts contain no "brief" outside the serialized legacy assignment, and that the new sentences are present.
- [x] 3.2 Verify with a harness regression that a legacy record whose args carry a brief resumes and produces a Review prompt whose directions do not mention the brief.

## 4. Parent skill

- [x] 4.1 Rewrite the start paragraph of `skills/openspec-loop/SKILL.md`:
  - `bb openspec-loop start [<change>] --json`;
  - name the change only when the owner named one or several are active;
  - write owner constraints into the plan before handoff;
  - report a several-changes refusal with the names;
  - never write a brief.

  Add the legacy resume refusal to the resume reporting rules. Verify that `grep -n 'brief\|from-existing-plan' skills/openspec-loop/SKILL.md` returns nothing and that the fixture agent's parent-skill checks in `tests/fixtures/agent.mjs` still pass in `npm test`.

## 5. Tests and stock cases

- [x] 5.1 Change the shared harness default in `tests/fixtures/workflow-harness.ts` to an existing-plan start with no brief, and migrate or delete the `tests/workflow.test.ts` cases that drive Propose. Keep the legacy-record cases from 2.3 and 3.2. Verify with `npm test`.
- [x] 5.2 In `tests/stock-launch.test.ts`, move the quote-heavy payload check from the brief to saved resume evidence and owner answers. Verify with `npm test`.
- [x] 5.3 In `tests/stock-integration.py` and `tests/fixtures/agent.mjs`:
  - drop `--brief` and `--from-existing-plan` from every start;
  - prepare the plan on disk for the cases that started fresh changes: reuse-checkout, next-change, other-change and the pagination case;
  - remove the fixture Propose handling;
  - add a bare-start case to the `fresh` lifecycle.

  Verify with `npm run test:stock -- --case fresh`, `--case ownership`, `--case retention`, `--case phase-models`, `--case verify-only`, `--case close-apply`, `--case close-archive` and `--case node-free-path`.

## 6. Integration

- [x] 6.1 On the final candidate with Node 24.22.1, run `npm run typecheck`, `npm test`, `bb plugin types --check`, `bb plugin build`, the docs test, and `npm run test:stock -- --case fresh`, `--case recovery` and `--case apply-drift`. Run `openspec validate start-loop-from-active-change --strict`. Verify that all pass and record the results in the phase result.

## Workflow follow-up

- After merge, update the installed plugin with `bb plugin update openspec-loop`, and close any open handoff that resume reports as an unfinished Loop-written plan.
