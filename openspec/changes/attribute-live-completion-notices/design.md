# Design

## Context

Loop claims each notice once in `src/phase-execution.ts`. It awaits `threads.send` and saves the outcome on the completed attempt, discarding the response. The pinned SDK exposes a nullable `messageSequence` for a sent message. For ordinary sends, BB returns the sequence of the parent’s `client/turn/requested` event.

Both live assessors currently mark completion attribution unavailable unconditionally. The disposable runner already reads the execution journal and paginated parent events. See [the proposal](proposal.md) for the observed impact.

## Goals / Non-Goals

Prove which parent input BB accepted and whether Review woke the turn that advanced it. Preserve the distinction between delivery, idle wake-up, successful advance and intervention counts. Keep the existing send mode, one-send claim, settlement gates, trial limits and scripted fixture checks. No BB changes or new operator configuration are needed.

## Decisions

### Save the sequence with the existing notice

On a sent reply with a non-null sequence, add `messageSequence` to the notice in the existing update for that run. Status already projects the notice. A queued reply, null sequence or uncertain send supplies no link. Preserve existing send states and never resend to improve evidence. A separate journal or event scan at send time would duplicate the receipt and introduce another ordering dependency.

### Match once in the shared trial code

Use the completed attempt’s owner and sequence to select one parent event by `seq`. Require an original `client/turn/requested` from `openspec-loop` with source `tell` and no retry. Reuse the structured checks from `accepted_notice` to join its unique `requestId` to one `turn/input/accepted.clientRequestId` and the turn lifecycle. Reject ambiguous or reused matches. Wording, plugin origin alone and elapsed time cannot distinguish two sends.

Use the same matches in the stock and mixed-provider assessors. Pass only proven parent request IDs to the intervention classifier. Assess each completion separately, including Apply. A matched steer accounts for an input. It supplies no evidence that a turn started because of that input. Keep approval classification, native owner decisions, advance receipts and Archive release checks independent.

### Bind the stock verdict to the awakened turn

Require Review’s request after the launch turn ended, targeting a new turn, followed by the next turn’s start and matching acceptance. Require the exact Review command to start after acceptance on that turn, complete successfully with exit code zero and no error, and enclose the one Apply dispatch. Reuse the existing command pairing and success checks. Report observed dispatch independently even when attribution is missing.

Keep event sequences and identifiers in local evidence only. The trial summary exposes classifications and counts. Missing or ambiguous links leave attribution unknown. A proven Review wake-up can coexist with an unknown total intervention count.

## Risks / Trade-offs

- A receipt can arrive during successor launch. Extend the concurrent advance test to show the predecessor retains its sequence with one send and one successor.
- A fixture can accidentally validate its own assumptions. Cross-check saved sequences against real BB events in the unpaid packaged greeting while retaining the independent fixture payload assertions.
- Native delivery remains an empirical question. On the next authorized stock probe, a normal send without a usable sequence or unique accepted request would disprove the assumption that the receipt suffices for that run. Record the missing link and keep the verdict inconclusive.
