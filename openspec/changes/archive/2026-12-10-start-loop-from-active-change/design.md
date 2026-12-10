# Design

## Context

See proposal.md for motivation. The current start path:

- `src/cli.ts` requires exactly one change name and a non-empty `--brief` of up to 16,000 characters. It passes `fromExistingPlan` through.
- `identifyStart` in `src/loop.ts` calls the host `intake` RPC with `identify: true`. `resolveWorkspace` in `src/host-workspace.ts` runs `openspec list --json`, derives `changeDir` from the given name, and returns before any mutable check. A non-identify intake with `fromExistingPlan` goes through `admitPlan` in `src/native-closeout.ts`. Without it, intake refuses an existing change directory.
- `records.create` in `src/handoffs.ts` stores `request.brief` in the run args and sets `entry` to `review` or `propose` from the flag. `sameOptions` compares change, brief, store and the flag for replay.
- The workflow script in `src/workflow.ts` serializes the whole args object, brief included, into every call's `Assignment`. The Review direction says to check the plan "against the agreed brief", and `scopeCriteria` lets the brief narrow revision scope.
- Propose support is spread across several places:
  - `src/phases.ts`, `src/phase-skills.ts` and the workflow `meta.phases`;
  - the `created` phase action, `proposed` / `proposalComplete` / `existingProposal` and the proposal-ownership checks in `src/loop.ts`;
  - `confirmWorkflows` in `src/host-workspace.ts`;
  - the phase model settings: `phasePreferences` is a Zod 4 `z.record(z.enum(phases), …)`, which rejects unknown keys and requires every key.

`openspec list --json` already returns `changes: [{ name, … }]` for the resolved root, so the host has the active change names without another command.

## Goals / Non-Goals

**Goals:**
- One start mode: an existing plan, with the change name optional when the root has one active change.
- The plan is the only statement of intent that workers receive.
- Recorded handoffs keep working for status, replay, close and inspection, and they resume wherever that still makes sense.

**Non-Goals:**
- Rewriting legacy records in the database. Their `request.brief`, `request.fromExistingPlan`, `args.brief` and Propose evidence stay as stored.
- Excluding changes that another open handoff already claims from the "only active change" count.
- Changing intake checks, Review freshness, settlement or closeout.

## Decisions

### 1. Resolve an omitted change name on the host, in the identify step

`resolveWorkspace` already parses `openspec list --json` before it derives `changeDir`. When `input.change` is absent, it reads `changes[].name`:
- With exactly one name, it uses that name.
- Otherwise it throws `No active change. Write the plan in the parent first.` or `Several active changes: a, b. Name one.`

The identify result returns the resolved name alongside the workspace. `preflightInput.change` becomes optional for `intake` only. `preflight` and the resume paths always pass the recorded name.

*Alternative considered:* resolving the name in the parent skill by running `openspec list`. That leaves the choice to the agent, and an agent filling that gap is what produced invented briefs. The host already has the listing.

*Alternative considered:* skipping changes that open handoffs claim. That counts differently from what the owner sees in `openspec list`, and it could silently pick a different change than the one the owner meant. Refusing and listing the names is predictable.

### 2. Replay matches on change, store and checkout, after name resolution

`sameOptions` compares `change` and `store`. The existing explicit-checkout alias rule stays. `start` checks for an existing handoff before identify only when the request names a change. A bare start runs identify first, fills `request.change` with the resolved name, and then runs the existing replay and conflict checks. If identify fails for a bare start, no replay is possible and the identify error is returned.

Legacy records still carry `brief` and `fromExistingPlan`. Ignoring both in the comparison means a named or bare start for a change with an open legacy handoff returns that handoff through status instead of reporting a parent conflict.

### 3. Every new handoff enters at Review through `admitPlan`

`records.create` always sets `entry: "review"` and no longer stores a brief in args. The host `intake` handler always admits through `admitPlan` when `identify` is false. `resolveWorkspace` drops the `fromExistingPlan` and `allowExisting` branches:
- intake requires a directory identity and reports `No active plan at <dir>. Write the plan in the parent first.`;
- preflight only resolves.

`native-closeout.ts` stops forcing the flag.

### 4. Remove Propose from the live phase set, keep it readable in history

`phases` becomes Review, Revise, Apply, Verify, Archive. The following go:
- the Propose skill, the Propose direction and its `existingProposal` text;
- the `entry === "propose"` branch in the script and the `created` action;
- the Propose clearance and result branches in `src/loop.ts`.

Stock history already parses call phases as plain strings in `src/stock.ts`, so recorded `Propose` calls stay readable without a separate list. The worker phase operation schema in `src/loop.ts` drops `Propose`. No live worker can hold a Propose assignment once no run dispatches one.

`confirmWorkflows` checks the remaining phase skills only.

### 5. Legacy resume: refuse only an unfinished Loop-written plan

The entry selection in resume becomes:
- `verify` for an accepted checkpoint;
- otherwise `revise` for a pending revision;
- otherwise `review` when the record has `admitted`, `reviewed` or `proposalComplete`;
- otherwise refuse with `This handoff began before Loop stopped writing plans and its plan was never finished. Close it with bb openspec-loop close <id> and start again once the plan exists.`

`resumeIdentity` keeps its ownership check for recorded `proposed` identities. A handoff that resumes uses `r.admitted?.identity ?? r.proposed` as today.

### 6. Tolerate saved Propose selections

- **Frozen selections.** `args.phaseModels` frozen in a legacy record may contain a `Propose` key. Before `phasePreferences.parse`, the resume path drops that key.
- **Saved settings.** Saved settings keys named `phase-worker:Propose` and `phase-worker:project:<id>:Propose` are ignored, because `parseKey` returns `undefined` for an unknown phase. `readSettings` already skips those keys. The `saveInput` check message changes from "all six" to "all five".
- **Settings screen.** The settings screen renders `phases`, so the Propose row disappears with no UI code change beyond copy.

### 7. Review and scope directions drop the brief

- The Review direction becomes: "Independently check the entire plan against the applicable canonical requirements and scenarios and for consistency among the proposal, design, spec deltas and tasks."
- `scopeCriteria` drops the two brief sentences and the brief clause in the beyond-scope list. It adds: "Owner constraints count only where the approved plan or a recorded owner answer states them."

Legacy args may still include `brief` in the serialized assignment. No direction refers to it, and the spec says it imposes no constraint.

### 8. Parent skill

`skills/openspec-loop/SKILL.md` changes in three ways:
- It runs `bb openspec-loop start [<change>] --json` with the change name only when the owner named one or the parent knows several changes are active.
- It states that owner constraints belong in the plan before handoff.
- It reports a refusal that lists several active changes back to the owner, with the names.

The skill no longer mentions a brief or `--from-existing-plan`.

## Risks / Trade-offs

- **[Owner constraints given only in chat no longer reach workers]** → The skill tells the parent to write them into the plan before handoff, and Review checks only the plan. That is the intended behavior: a constraint outside the plan was never enforced by Verify anyway.
- **[A store-backed root with many active changes makes the bare form refuse every time]** → The refusal lists the names. Naming the change keeps working exactly as before.
- **[Large stock tests start fresh changes through the fixture Propose]** → Those cases must prepare a plan on disk before `start` (tasks group 5). The large-payload transport check moves from the brief to resume evidence and owner answers, which the transport already carries.
- **[A legacy open handoff stuck at Propose can no longer resume]** → Resume refuses with the close command. Close needs only settlement proof, which these handoffs already satisfy or report.
- **[Removing a phase from a strict Zod record breaks parsing of stored data]** → Covered by decision 6 and a regression test with a legacy record.

## Migration Plan

1. Update the plugin. No database migration runs.
2. Close any open handoff whose plan Loop never finished. Status shows `entry: "propose"` for these. Resume reports the same instruction.
3. Rollback: reinstalling the previous build reads the same records. Handoffs created by the new build have `entry: "review"`, no brief and no `fromExistingPlan`. The previous build reads a missing flag as an ordinary start for replay comparison only, and resumes a recorded `review` entry normally.
