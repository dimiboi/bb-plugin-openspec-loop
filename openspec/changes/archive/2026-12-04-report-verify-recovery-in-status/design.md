# Design

## Context

`status()` delegates open archive intents to reconciliation. For other bound terminal handoffs, `report()` calls `releaseProof()` and reports its first error. The strict resume path additionally qualifies the runtime, checks the accepted Apply against stock history, and checks current workspace identity, inputs, owner answers and review state. An archived Verify worker in `error/error` can fail the ordinary proof before Loop examines its interrupted command.

## Goals / Non-Goals

Keep recovery advice in the owning parent's existing status response, additive to stock errors, provider cause, settlement diagnostics and any saved audit. Keep the assessment specific to failed Verify before archive. Process discovery, service cleanup, archive reconciliation and new override mechanisms are outside this design.

## Decisions

1. **Share the evidence checks with strict resume.** Evaluate the current bound attempt using the existing predecessor proof and strict checkpoint checks. Reuse a successful proof within the status read. Evaluate the pinned host, planning root, accepted Apply result, current fingerprint, pending decisions and outstanding review gates before showing a command. Inferring eligibility from an absent settlement error would miss checkpoint drift.
2. **Inspect an exception candidate independently of acceptance.** For the bound failed live call, use retained worker events to identify a unique interrupted local command with the existing exact witness. Evaluate that candidate in memory against the same narrowly scoped proof used by resume, including worker identity, other commands, tasks, retries and reported PIDs. Share the evidence portion of `recordableMissingExit()` and keep owner text, acceptance time and durable audit creation on the mutating path. Calling resume as a dry run could reserve or submit a successor. Matching an error string alone could conceal another writer.
3. **Preserve writer diagnostics independently of candidate discovery.** When settlement fails early, use the existing read-only task, terminal and reported-process checks to surface known writers from verified worker identity and retained writer evidence. In particular, inspect the bound failed worker's terminal sessions even if ordinary inventory stops at `error/error` and command history yields no unique witness. Report the implicated run, call, worker and available task, terminal session or process details. This inspection supplies diagnostics only and leaves both commands withheld when a writer is known.
4. **Present only supported actions.** Add an optional recovery detail to the report. On success, identify the accepted checkpoint and give the strict command. For a candidate, show the witness and limits and end the command template with an empty `--risk-acceptance ''` value that the existing CLI rejects. Tell the owner to supply their own rationale. Existing audits remain distinguishable from candidates. Capture the durable handoff evidence used for assessment and compare it with the current row immediately before returning, after all asynchronous reads. If the row changed, discard the computed recovery detail or reassess against the new row. The comparison covers closure, intent, decisions and audit even when the bound run and attempt are identical. The owning-parent skill reports the advice and waits for instruction.

## Risks / Trade-offs

- **Elapsed time or a concurrent change can invalidate advice.** Resume and first Verify clearance retain their fresh checks. Status grants no clearance.
- **Missing history or an unregistered surviving service can limit what Loop knows.** Incomplete required coverage blocks the action. The one-exit path explicitly names the remaining uncertainty even when BB lists no active tasks.
- **Settlement reads can be expensive.** Restrict candidate inspection to the matching failed Verify and reuse already-read evidence within the assessment where its freshness rules permit.

## Migration Plan

Compute the optional response detail from existing handoff and stock records on demand. Existing consumers can ignore it. Rolling back the reporting change requires no data conversion.
