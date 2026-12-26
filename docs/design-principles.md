# Design principles

**Code enforces invariants. Agents judge the work.** A parent or worker can reach different conclusions on successive runs. Use [who decides what](#who-decides-what) to locate a failure and [the contributor checklist](#before-you-add-code-check) before adding a mechanism.

The [canonical spec](../openspec/specs/openspec-change-loop/spec.md) defines required behavior. This page explains the design and [known gaps](#known-gaps). Change behavior through an OpenSpec change that updates the spec. For the operating procedure, see [Loop concepts](concepts.md).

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
| Invariants | Code | Workspace ownership and claims, writer settlement, archive safety, checker round limits |
| Facts | Code | Facts code produces itself: workspace fingerprints, digests it computes, native archive validation, exit codes of commands it runs |
| Result structure | Code | Validating each worker result against its schema |
| Whether a change is correct | Independent checker (Review, Verify) | Findings, verdict kind, scope classification |
| What happens after a run ends off the designed path | Owning parent thread | Report a blocker, request an owner decision or carry out an authorized control |
| Scope and irreversible calls | Human | Beyond-scope changes, plan decisions, actions that can't be undone |

Code never interprets model-written text or makes a judgement call. It may match machine-defined values: exit codes, error codes, digests and enum fields. An agent never overrides an invariant.

## Enforce ownership of writes

**Reliable automation requires enforceable ownership of writes.** Loop's claims serialize cooperating deliveries. Its [settlement checks](concepts.md#settlement) inspect workers, queues, terminals and processes. A quiet worker can become active after the last check. Neither a saved claim nor another scan revokes access to the files.

The design goal is to prevent an earlier attempt from changing the checkout or shared spec root after release or transfer. BB or the host could revoke access and wait for existing writers to finish before releasing either resource. Another approach is to isolate each attempt and let a trusted operation publish only the exact verified changes against an unchanged baseline. A separate worktree alone gives no such guarantee if the old worker can still write to the destination.

Keep the current checks and holds wherever ownership remains uncertain. Diagnostics can explain a refusal. Before adding a safety check, identify the write it would prevent, what enforces that boundary and which checks the guarantee could replace. Test that the old attempt cannot write while the checkout is unclaimed or after a new writer takes over. Verify that the new writer can make its authorized changes.

## Results

- **Structured, once.** A worker records its result once, through Loop's tool, whose schema uses fixed enums where a choice is involved. Loop validates it, saves it and routes on the typed fields. The saved result is authoritative.
- **No copies.** Workers never restate a verdict to prove it and never forward a Loop-generated receipt or Archive observation. Loop records the accepted outcome itself and advances the next one-phase stock run from that saved acceptance and the fixed transition table. A stock result is transport only; it never grants or denies a transition. Independent agents judge the work.
- **Don't ask for facts the plugin has.** If Loop already knows a value, such as the pinned checkout, a file's digest or a previous result, it uses it instead of asking a worker to report it and then checking the report. Writable permission is BB's policy and observed host-path state, never a worker-declared root list or unrestricted flag.

### When a result is invalid

1. **The same worker fixes it.** Loop's tool returns its validation errors to the worker in the same call. The worker still has its context and resubmits. This covers missing fields, wrong enum values and contradictions such as a clean verdict that lists findings.
2. **Otherwise the run ends.** If the call ends without a valid result, including a stock schema failure, the run ends with a typed reason and the parent decides.
3. **Never in code.** No normalising values, guessing intent or falling back to defaults. Nobody but the worker edits its result: if the parent or a separate step rewrote a Review or Verify verdict, the check would no longer be independent.

## Runs and the parent

Each stock run performs one phase. On completion the parent calls `advance` with that exact run ID. Loop uses the saved acceptance and [fixed transition table](reference/phases.md#three-destination-outcome). Archive success comes from observed disk state and settlement.

- **Keep recovery explicit.** A failed call, blocked gate, escalation or missing exit requires parent attention. Loop refuses stock replacements and provider retries. The owner can direct a fresh attempt after settlement.
- **Keep choices with the owner.** The parent reports evidence and uses the authorized command. Beyond-scope changes and irreversible choices go to the human. The parent's confidence cannot grant authority.
- **Enforce safety in code.** The parent can stop early. It cannot exceed the checker limit or bypass a required Verify. Loop must refuse release when required evidence is missing or shows unsettled work.
- **Use status for action.** The parent uses [Loop status](reference/status.md) for outcomes, rounds and frozen settings. Contributors diagnosing a failure can also inspect worker transcripts.

## Evidence before mechanism

Choose evidence based on the failure you want to prevent.

- **A defect in Loop's own code,** such as a race, a broad `catch` or a lost hold: a deterministic failing test or stock case is enough. The defect is real once the test shows it.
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

- Keep `catch` blocks in claim, handoff and archive code narrow: catch the one conflict you expect and let anything else surface.
- Serialize writers of the same record instead of reconciling their outcomes afterwards.
- Concurrency tests need negative controls: a truly conflicting outcome and an unrelated error must still fail.

## Known gaps

Two dependencies can still interrupt a valid delivery. Watch for these symptoms in ordinary runs.

**Upstream diagnostic envelopes.** Where the installed BB plugin SDK exposes no machine code, Loop matches documented BB envelopes for expired runs, resume rejection, deleted owners and terminal failed turns. A reworded upstream message is treated as unavailable evidence and keeps the handoff and claims held. Status names the unsupported envelope. A BB release that adds machine codes for these envelopes would remove this dependency.

**Host path and permission observation.** The BB SDK and stock CLI expose no inventory of a worker's effective write roots. Loop checks that the pinned checkout and planning root exist and are accessible on the host, and relies on BB's permission policy and native permission events for actual tool permission. A worker is never asked to declare an unrestricted policy. An Archive helper's exit and diagnostics are still visible only to the worker that ran it.

## Before you add code, check

- Does it read, compare or normalise model-written text? Make it a typed field, or move the decision to the checker or the parent.
- Does it make a worker repeat or report something Loop has? Use Loop's value.
- Does it branch inside a run? If it chooses between different actions, end the run with a typed reason.
- What shows the failure: a failing test for a defect in Loop's code, or a real or live run for agent or infrastructure behaviour? If nothing, don't add it.
- Does it guard an irreversible action? Keep `catch` blocks narrow, serialise writers and add negative controls.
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
