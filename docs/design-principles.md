# Design principles

OpenSpec Loop coordinates models. Its workers and the parent thread that owns a delivery are language models, and their output varies from run to run: the same task produces different wording, different structure and sometimes different conclusions. This page is for contributors. It explains how Loop is meant to handle that, and which designs to avoid.

The short version: **code enforces, agents judge.**

The [canonical spec](../openspec/specs/openspec-change-loop/spec.md) states current behaviour; this page states direction. Change behaviour through an OpenSpec change that updates the spec, not as a side effect of other work. [Known gaps](#known-gaps) lists where they differ today.

## Why this matters

When a delivery stalls, first ask which part failed. Did the worker make a mistake, did Loop lose a valid result, or did an invariant correctly prevent an unsafe action? The answer determines what to fix.

### Lessons from past deliveries

**Save the verdict once.** In one delivery, Apply recorded 1,240 characters of evidence and returned a 419-character summary to BB Workflows. The verdict was unchanged, yet Verify could not start. Resuming sent the work through Review again. [Rules for abbreviated checks](../openspec/changes/archive/2026-12-13-tolerate-benign-verdict-forwarding-drift/proposal.md) still left other ways for the copies to differ. [Receipt routing](../openspec/changes/archive/2026-12-19-route-phase-results-by-receipt/proposal.md) removed the need to reproduce the verdict. If two model-written accounts must match, first ask why the second account exists.

**Keep progress separate from activity.** The [old progress check](../openspec/changes/archive/2026-12-20-remove-full-verdict-transport/proposal.md) used the first word of the evidence and the findings. Rephrasing could make an unchanged repair look different. Loop can establish whether the checked workspace changed. Only independent Verify can judge whether the repair resolved the defect.

### Lessons from independent tests

**Test disagreement between observers.** The receipt change passed independent Verify and 17 packaged cases. A separate experiment after archive then exposed a [race between archive observers](../openspec/changes/archive/2026-12-19-preserve-concurrent-archive-inspections/proposal.md). One observer saved success while another saw changed files. The second could release both holds despite the discrepancy. A concurrency test needs both an identical observation that can safely be reused and a conflicting one that must preserve the holds.

**Distinguish a lost reply from missing proof.** Fault injection showed that a [replacement worker could bypass a refused receipt](../openspec/changes/archive/2026-12-19-recheck-receipt-on-failed-retry/proposal.md). Another probe [removed a required predecessor from history](../openspec/changes/archive/2026-12-19-preserve-stock-handoff-contracts/proposal.md) between clearance checks. Loop had already saved permission to proceed by the time it reported the error. Check the required proof before granting authority. Test the opposite case too. If only the reply was lost, a valid saved acceptance remains usable once writers settle.

## Who decides what

| Concern | Owner | Examples |
|---|---|---|
| Invariants | Code | Workspace ownership and claims, writer settlement, archive safety, round and budget limits |
| Facts | Code | Facts code produces itself: workspace fingerprints, digests it computes, native archive validation, exit codes of commands it runs |
| Result structure | Code | Validating each worker result against its schema |
| Whether a change is correct | Independent checker (Review, Verify) | Findings, verdict kind, scope classification |
| What happens after a run ends off the designed path | Owning parent thread | Redispatch, resume, stop or escalate |
| Scope and irreversible calls | Human | Beyond-scope changes, plan decisions, actions that can't be undone |

Code never interprets model-written text or makes a judgement call. It may match machine-defined values: exit codes, error codes, digests and enum fields. An agent never overrides an invariant.

## Results

- **Structured, once.** A worker records its result once, through Loop's tool, whose schema uses fixed enums where a choice is involved. Loop validates it, saves it and routes on the typed fields. The saved result is authoritative.
- **No copies.** Workers never restate a verdict to prove it. BB still requires two kinds of forwarding. After Loop records a phase result, the worker relays its opaque receipt unchanged. When Archive observation returns a `workflowResult`, the worker forwards that entire machine-generated object verbatim. Loop checks call identity and exact agreement with the expected value. Independent agents judge the work.
- **Don't ask for facts the plugin has.** If Loop already knows a value, such as the pinned checkout, a file's digest or a previous result, it uses it instead of asking a worker to report it and then checking the report.

### When a result is invalid

1. **The same worker fixes it.** Loop's tool returns its validation errors to the worker in the same call. The worker still has its context and resubmits. This covers missing fields, wrong enum values and contradictions such as a clean verdict that lists findings.
2. **Otherwise the run ends.** If the call ends without a valid result, including a stock schema failure, the run ends with a typed reason and the parent decides. The only exception is the identical repeat described under [Runs and the parent](#runs-and-the-parent).
3. **Never in code.** No normalising values, guessing intent or falling back to defaults. Nobody but the worker edits its result: if the parent or a separate step rewrote a Review or Verify verdict, the check would no longer be independent.

## Runs and the parent

Inside a run, code follows the designed path: a typed field of a validated result chooses each step. Review findings go to Revise, Verify findings go to Repair, and a worker's `retryable` block gets a fresh worker, all within the round limit. Don't write recovery branches.

- **Identical repeat.** Code may repeat a call once, with the same assignment and inputs, after positive machine evidence establishes that a failure carried no information and inputs are unchanged. The current stock contract supplies no such proof.
- **Anything else ends the run.** A choice between different actions ends the run with a typed reason. Between runs, the owning parent picks one value from a fixed enum, and code carries it out and records it. If the parent isn't live, nothing advances.
- **Rails are code.** The parent can stop before a limit, never after it. It can't release a held checkout, skip a clean Verify or bypass archive safety.
- **The human decides by rule.** Beyond-scope and irreversible decisions go to the human because of what they are, not because a model feels unsure. Self-assessed uncertainty is not a safety rail.
- **Status at runtime, transcripts for diagnosis.** At runtime the parent decides from Loop's status: the recorded results, rounds and frozen settings. A contributor diagnosing a failure reads the worker transcripts.

## Evidence before mechanism

What counts as evidence depends on what the change addresses:

- **A defect in Loop's own code,** such as a race, a broad `catch` or a lost hold: a deterministic failing test or stock case is enough. The defect is real once the test shows it.
- **An invariant guarding an irreversible action:** a deterministic reproduction through Loop's own code is enough. If the reproduction needs a scripted worker to misbehave, the next point applies.
- **A mechanism aimed at agent or infrastructure behaviour,** such as a retry, a check on worker output, a limit or a required setting: it needs real agents or real infrastructure failing in a real or live run. A scripted fake doesn't count, and analysis alone is a hypothesis.

Then:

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

Loop must work in a repository with no setup beyond installing the plugin. Requiring a final-checks file made Loop refuse a repository at start to guard against a verifier skipping checks. We had identified that risk by reading code and had seen no such failure in a delivery. Don't add required per-repository files, settings or steps. An optional setting needs a default that works.

## Prefer deletion

As models improve, coordination that once helped can become overhead. Remove one unnecessary component at a time. Use focused tests to show the invariants still hold. Review ordinary delivery history for evidence of any new failure.

## Safety and concurrency code

- Keep `catch` blocks in claim, handoff and archive code narrow: catch the one conflict you expect and let anything else surface.
- Serialize writers of the same record instead of reconciling their outcomes afterwards.
- Concurrency tests need negative controls: a truly conflicting outcome and an unrelated error must still fail.

## Known gaps

Two dependencies can still interrupt a valid delivery. Watch for these symptoms in ordinary runs.

**Infrastructure error wording.** In [worker settlement](../src/worker-settlement.ts), `checkRepairs` uses BB error wording to recognise when the correction limit prevented another send. `failedCallTurn` relies on wording to link a failed call to a worker turn. For the matched terminal provider error, `classifyFailure` uses structured metadata. Refusal wording can veto recovery even when codes are present. Only when both HTTP status and provider code are absent can a transport token in the message qualify the failure for recovery. These checks read BB and provider diagnostics, never model prose or tool output.

After an upstream wording change, look for unexplained settlement holds, misattributed failures, missed retries or retries after a refusal. Stable BB events identifying corrective sends and failed requests, plus structured provider refusal and transport codes, would remove this dependence on wording.

**Worker forwarding.** A model can alter or omit a receipt or Archive result even when the work is valid. If a handoff stalls, compare what [Loop](../src/loop.ts) returned with what [Workflows](../src/workflow.ts) recorded for the same call. Look for a missing result or an identity, receipt or result mismatch reported by `acceptanceMismatch`. BB could remove both forwarding steps by passing Loop's tool result directly to the bound workflow call.

Other known gaps and exceptions remain.

- Workers report their writable roots, because the BB SDK and stock CLI expose no inventory of a worker's effective write roots. An Archive helper's exit and diagnostics are visible only to the worker that ran it.
- Some infrastructure and hold checks still convert lower-level errors into a settlement report. Keep unexpected persistence failures visible and preserve the holds.
- Automatic infrastructure recovery chooses between different actions in the background. It is a deliberate exception. Revisit it when ordinary deliveries show how it handled an infrastructure failure.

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
