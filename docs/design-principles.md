# Design principles

Aim for the experience of BB Workflows. A user commissions one agreed OpenSpec change, starts Loop, watches if interested and normally returns for the delivered result. Routine revisions, repairs and fresh independent checks should proceed quietly within granted authority. Human approval and merge policies still apply.

The [canonical spec](../openspec/specs/openspec-change-loop/spec.md) governs current behavior. The design goals below guide future OpenSpec changes. Follow [Loop concepts](concepts.md) and the [parent procedure](../skills/openspec-loop/SKILL.md) today.

## Design goals

### Keep one delivery history

Keep one identity from admission through archive and checkout release. Preserve the order and evidence of every attempt, decision, failure and repair across worker changes and restarts. A later delivery of the same change gets its own identity. Build progress and recovery from the same saved facts.

Give agents general operations to continue, iterate, revisit a phase, escalate, record a decision and resume. Code checks which operations are legal and enforces their prerequisites. A new reason for asking a question should rarely need a plugin release. Use the parent for judgement and context. Question any step that needs a model just to relay a fact or a predetermined instruction.

**Preserve the outcome while revising the means.** Editing an artifact can clarify an existing commitment. For example, adding a missing test case for agreed reconnect behavior can stay within scope. Choosing between two materially different reconnect behaviors needs the user's direction.

- A Review finding can lead to Revise and fresh independent Review. An implementation defect can go from Verify to Apply for repair and then to fresh independent Verify.
- If Apply or Verify reveals a plan defect, return to Revise through an authorized transition. Require independent Review of the revised plan before resuming implementation and independent Verify of the resulting candidate before Archive. The proposer cannot certify the revision.
- Retain earlier evidence for inspection. Invalidate only the conclusions that depend on changed inputs. Recheck those dependencies before relying on a result. Revisiting a phase never waives a gate.

### Ask the human when a decision is theirs

At any phase a worker can surface an unexpected circumstance to the owning parent. The parent should investigate with the broader context and resolve in-scope difficulties. Make stalled progress visible, bound repetition and change approach or stop when work stalls. Never retry automatically.

When intent is missing or new authority is needed, pause dependent work. Ask one clear question in context, explain useful options and their consequences, recommend one with reasons and allow a custom answer. Silence grants no authority. Keep native permissions in BB's original interaction.

Save the question, evidence, answer, source and timing against the exact delivery, attempt and decision. The agent interprets the answer and chooses an allowed continuation. Carry the answer to the appropriate phase without requiring the user to run commands or restart delivery. A stale answer cannot direct later work. Stop, settlement, independent checks and archive safeguards still apply.

### Show progress once

Aim for one live chat widget per delivery that remains easy to find after reload and in long conversations. Show completed phases and outcomes, current work and elapsed time, what remains, holds, decisions and final disposition. Distinguish queued from running work, waiting for an answer, confirmed archive and checkout release.

Let the user answer in context and expand the history to inspect each step in order, including revisions and repairs, exact evidence and links to verified workers. Keep concurrent deliveries distinct. Users should be able to follow progress without opening worker threads or reading a new card or message for each phase. Keep open work accessible in long conversations.

## Why this matters

When a delivery stalls, first ask which part failed. Did the worker make a mistake, did Loop lose a valid result, or did an invariant correctly prevent an unsafe action? The answer determines what to fix.

### Lessons from past deliveries

**Save the verdict once.** In one delivery, Apply recorded 1,240 characters of evidence and returned a 419-character summary to BB Workflows. The verdict was unchanged, yet Verify could not start. Resuming sent the work through Review again. [Rules for abbreviated checks](../openspec/changes/archive/2026-12-13-tolerate-benign-verdict-forwarding-drift/proposal.md) still left other ways for the copies to differ. [Receipt routing](../openspec/changes/archive/2026-12-19-route-phase-results-by-receipt/proposal.md) removed the need to reproduce the verdict. Today [Loop's saved acceptance](concepts.md#owner-driven-continuation) supplies the transition directly. If two model-written accounts must match, first ask why the second account exists.

**Keep progress separate from activity.** The [old progress check](../openspec/changes/archive/2026-12-20-remove-full-verdict-transport/proposal.md) used the first word of the evidence and the findings. Rephrasing could make an unchanged repair look different. Loop can establish whether the checked workspace changed. Only independent Verify can judge whether the repair resolved the defect.

### Lessons from independent tests

**Test disagreement between observers.** The receipt change passed independent Verify and 17 packaged cases. A separate experiment after archive then exposed a [race between archive observers](../openspec/changes/archive/2026-12-19-preserve-concurrent-archive-inspections/proposal.md). One observer saved success while another saw changed files. The second could release both holds despite the discrepancy. A concurrency test needs both an identical observation that can safely be reused and a conflicting one that must preserve the holds.

**Distinguish a lost reply from missing proof.** Fault injection showed that a [replacement worker could bypass a refused receipt](../openspec/changes/archive/2026-12-19-recheck-receipt-on-failed-retry/proposal.md). Another probe [removed a required predecessor from history](../openspec/changes/archive/2026-12-19-preserve-stock-handoff-contracts/proposal.md) between clearance checks. Loop had already saved permission to proceed by the time it reported the error. Check the required proof before granting authority. Test the opposite case too. If only the reply was lost, a valid saved acceptance remains usable once writers settle.

## Who decides what

| Concern | Owner | Examples |
|---|---|---|
| Durable facts and structure | Code | Workspace identity, evidence, result schemas, execution and decision records |
| Authority and safety | Code | Permissions, claims, independent assignments, settlement, safe transitions, cancellation, recovery and archive gates |
| Correctness | Independent Review and Verify agents | Assess the plan and the implementation against the agreed criteria and report findings |
| Meaning and response | Workers and owning parent | Interpret instructions, judge whether to repair implementation, revise artifacts, change approach or seek a decision |
| Intent and authority | Human | Set scope, resolve consequential tradeoffs, grant new authority and decide irreversible actions |

Loop combines deterministic checks and instructions for fallible agents. Code can compare machine-defined values such as exit codes, digests and enum fields. It never infers intent from prose. An agent's judgement cannot override an invariant.

## Enforce ownership of writes

**Reliable automation requires enforceable ownership of writes.** Loop's claims serialize cooperating deliveries. Its [settlement checks](concepts.md#settlement) inspect workers, queues, terminals and processes. A quiet worker can become active after the last check. Neither a saved claim nor another scan revokes access to the files.

The design goal is to prevent an earlier attempt from changing the checkout or shared spec root after release or transfer. BB or the host could revoke access and wait for existing writers to finish before releasing either resource. Another approach is to isolate each attempt and let a trusted operation publish only the exact verified changes against an unchanged baseline. A separate worktree alone gives no such guarantee if the old worker can still write to the destination.

Keep the current checks and holds wherever ownership remains uncertain. Diagnostics can explain a refusal. Before adding a safety check, identify the write it would prevent, what enforces that boundary and which checks the guarantee could replace. Test that the old attempt cannot write while the checkout is unclaimed or after a new writer takes over. Verify that the new writer can make its authorized changes.

## Results

- **One authoritative result.** A worker submits a structured result through Loop's tool. Loop validates it, saves it once and routes on typed fields. The executor records BB completion separately.
- **Use facts at their source.** Never ask a worker to reproduce a pinned checkout, digest or previous result. Use BB's permission policy and observed host paths. A worker cannot attest to its own write authority.

### When a result is invalid

1. **The same worker fixes it.** Loop's tool returns its validation errors to the worker in the same call. The worker still has its context and resubmits. This covers missing fields, wrong enum values and contradictions such as a clean verdict that lists findings.
2. **Otherwise the run ends.** If the call ends without a valid result, the run ends with a typed reason and the parent decides.
3. **Never in code.** No normalising values, guessing intent or falling back to defaults. Nobody but the worker edits its result: if the parent or a separate step rewrote a Review or Verify verdict, the check would no longer be independent.

## Runs and the parent today

Today the parent [emits one preview on admission](guides/follow-progress.md#read-the-launch-receipt). The composer lists open work. The delivery panel follows current work and lets you select exact attempts. The owning parent still handles decisions in chat. Each Loop run performs one phase. A parent can grant continuation at start for a full delivery. Each fresh eligible completion can launch one settled successor through Archive dispatch. With no grant, an exception or final closeout, the parent acts on the exact run ID. Inspection, restart and cleanup cannot dispatch. Loop uses the saved acceptance and [fixed transition table](reference/phases.md#three-destination-outcome). Archive success comes from observed disk state and settlement.

- **Keep recovery explicit.** A failed call, blocked gate, escalation or missing exit requires parent attention. Loop accounts for any BB retry or additional dispatch in clearance and settlement. An answer requires explicit resume. The owner can direct a fresh attempt after settlement. Limit identical repeats to one after a failure that provides no information.
- **Keep choices with the owner.** The parent reports evidence and uses the authorized command. Beyond-scope changes and irreversible choices go to the human. The parent's confidence cannot grant authority.
- **Enforce safety in code.** The parent can stop early. It cannot exceed the checker limit or bypass a required Verify. Loop must refuse release when required evidence is missing or shows unsettled work.
- **Use status for action.** The parent uses [Loop status](reference/status.md) for outcomes, rounds and frozen settings. Contributors diagnosing a failure can also inspect worker transcripts.

## Evidence before mechanism

Choose evidence based on the failure you want to prevent.

- **A defect in Loop's own code,** such as a race, a broad `catch` or a lost hold: a deterministic failing test or packaged case is enough. The defect is real once the test shows it.
- **An invariant guarding an irreversible action:** a deterministic reproduction through Loop's own code is enough. If the reproduction needs a scripted worker to misbehave, the next point applies.
- **A mechanism aimed at agent or infrastructure behaviour,** such as a retry, a check on worker output, a limit or a required setting: it needs real agents or real infrastructure failing in a real or live run. A scripted fake doesn't count, and analysis alone is a hypothesis.

### Choose the smallest fix

- **Ask what the agent was missing.** When a failure recurs, look first at the agent's context, tools and instructions, then fix the mechanism that owns the decision. Don't add a retry, and don't just tell the agent to try harder.
- **A flaky test is a bug.** Fix the test or the race behind it. Never add a rerun.
- **Put cheap feedback first.** Run the [focused check](../openspec/changes/archive/2026-12-04-run-focused-checks-before-stock-matrix/proposal.md) that can expose a defect before starting an expensive matrix. Loop's eight checker rounds are an upper bound. A repair can introduce complexity without resolving the finding.
- **Test a hypothesis through ordinary use.** Start with a failure in existing thread history or workflow logs. State the likely cause, the smallest change that addresses it and what would show the explanation was wrong. After a few ordinary deliveries, inspect the relevant runs for recurrence or new problems. If none exercised the affected path, the question stays open. Do not schedule extra model runs or delay delivery to collect a sample.

### How we improve Loop

```mermaid
flowchart TD
    history["Existing thread history and logs"] --> hypothesis["Form a hypothesis"]
    hypothesis --> change["Make the smallest justified change"]
    change --> tests["Run focused regression tests"]
    tests --> usage["Continue normal usage"]
    usage --> inspect["Inspect logs after a few deliveries"]
    inspect --> decision{"Further improvement needed?"}
    decision -->|Yes| hypothesis
    decision -->|No| usage
```

## Out of the box

Once the [host and project requirements](../README.md#requirements) are met, Loop should need no additional repository-specific configuration. Requiring a final-checks file made Loop refuse a repository at start to guard against a verifier skipping checks. We had identified that risk by reading code and had seen no such failure in a delivery. Don't add required per-repository files, settings or steps. An optional setting needs a default that works.

## Prefer deletion

As models improve, coordination that once helped can become overhead. Remove one unnecessary component at a time. Use focused tests to show the invariants still hold. Review ordinary delivery history for evidence of any new failure.

## Safety and concurrency code

- **Give each state transition one owner.** Route every caller through its decision point. Name the facts the decision depends on and check them against the latest durable state where the change commits. Keep error handling specific to the expected conflict. The [transition policy](../src/transition-policy.ts) holds the facts that let a completed phase start its successor, and its [test](../tests/transition-policy.test.ts) pins each one.
- **Preserve observed facts.** Merge compatible progress and retain contradictions when an older read arrives. Observations establish facts and projections display them. Permission comes from the action's own proof and current prerequisites. Isolate notice, cleanup and other bookkeeping from decisions that do not depend on them.
- **Keep live eligibility and historical settlement distinct.** Live action needs fresh, sufficient proof of the exact target. Settlement accounts for all work that ran, including later turns and retries. An action refusal leaves that historical proof available.
- **Respect external boundaries.** Local transactions order local decisions. BB Stop acts on a thread, and activity can change after dispatch. Record the reply against its exact request and prove settlement independently.
- **Test the race and the normal path.** Control the ordering of two observers and assert the resulting state and side effects. Include compatible progress, conflicting evidence and an ordinary successful action. Prefer removing duplicated checks or decisions when the same proof covers them.

## Known gaps

Two dependencies can still interrupt a valid delivery. Watch for these symptoms in ordinary runs.

**Upstream diagnostic envelopes.** Where the installed BB plugin SDK exposes no machine code, Loop matches documented BB envelopes for expired runs, resume rejection, deleted owners and terminal failed turns. A reworded upstream message is treated as unavailable evidence and keeps the handoff and claims held. Status names the unsupported envelope. A BB release that adds machine codes for these envelopes would remove this dependency.

**Host path and permission observation.** The BB SDK exposes no inventory of a worker's effective write roots. Loop checks that the pinned checkout and planning root exist and are accessible on the host, and relies on BB's permission policy and native permission events for actual tool permission. A worker is never asked to declare an unrestricted policy. An Archive helper's exit and diagnostics are still visible only to the worker that ran it.

## Before you add code, check

- Does it read, compare or normalise model-written text? Make it a typed field, or move the decision to the checker or the parent.
- Does it make a worker repeat or report something Loop has? Use Loop's value.
- Does it require judgement? End the phase with a typed outcome and leave the choice to the authorized agent or human.
- What shows the failure: a failing test for a defect in Loop's code, or a real or live run for agent or infrastructure behaviour? If nothing, don't add it.
- Does it grant authority or commit a transition? Identify its owner, current dependencies and external boundary.
- Does it need a new required setting? Find a default.
- Could deleting something solve the same problem?

## What external research tells us

| Source and observation | How we apply it in Loop |
|---|---|
| OpenAI's [Harness engineering](https://openai.com/index/harness-engineering/) describes enforcing architectural boundaries with structural tests and investigating which capability a failing agent lacked. | Enforce ownership and archive safety in code. If Review misses a scope change, check whether it could see the original acceptance criteria. |
| OpenAI's [Structured Outputs](https://openai.com/index/introducing-structured-outputs-in-the-api/) explains that a response can satisfy its schema and still contain incorrect values. | Reject a clean verdict that lists findings. Leave the judgement about whether the implementation meets the brief to independent Verify. |
| Stripe's [Minions, part 2](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2) describes local lint feedback and one opportunity to repair a failed CI run before human review. | Give workers fast feedback. Stripe's two CI runs address a different cost trade-off from Loop's checker rounds. |
| In Anthropic's [long-running application experiments](https://www.anthropic.com/research/harness-design-long-running-apps), an independent evaluator exercised agreed behaviours in a running application. Later iterations sometimes added complexity and an earlier result was preferable. | Give Verify the agreed criteria and access to the actual result. Ask which defect the latest repair resolved. |
| [τ-bench](https://arxiv.org/abs/2406.12045) compared the final database state with the intended state. Agents that succeeded once could fail on another attempt. | Inspect the delivered files, archive outcome and ownership state. A single clean delivery gives limited evidence about recurrence. |
| Anthropic's [Demystifying evals for AI agents](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) describes how transcript review can reveal that a grader rejected a valid solution. | When investigating a stop, trace the first disagreement between the worker, Loop and the observed outcome. Use existing delivery history for this diagnosis. |
