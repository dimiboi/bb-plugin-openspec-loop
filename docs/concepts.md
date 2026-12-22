# Loop concepts

Read this when you want to understand the IDs, claims and state changes shared by the guides.

## Terms

| Term | Meaning |
| --- | --- |
| Preparation | Owner-scoped reservation for writing the agreed brief into native artifacts. Its ID becomes the handoff ID when start admits that plan. |
| Handoff | Durable Loop record for one named OpenSpec change. Holds the pinned workspace, current attempt, owner decisions and delivery evidence. Its ID stays stable across resumes. |
| Attempt | One Loop submission reservation. It gets an ID before stock returns a run ID. A successful owner resume creates a successor attempt with a stock predecessor. |
| Run | The stock BB Workflows execution bound to an attempt after Loop verifies its identity. |
| Worker | Thread created by stock Workflows for a live phase call. Its clearance is scoped to the pinned assignment and stock identity. |
| Owner and parent | The owner is the person who directs the change. The parent is the originating BB project thread that owns the handoff and can exercise the controls on the owner's instruction. |
| Checkout claim | The preparation or open handoff's exclusive ownership of the canonical Git worktree root on its BB host and plugin database. |
| Archive intent and hold | The recorded intent pins the expected native closeout and its destination before the archive invocation. Its hold protects the physical main-spec root, including when separate worktrees share a planning store. |
| Settlement | Proof that the bound run, its resume ancestry and their writers are accounted for and have stopped work relevant to the handoff. |
| Disposition | Loop's recorded closeout verdict. See [Status JSON](reference/status.md) for its values and separate stock execution status. |

## Handoff states

```mermaid
flowchart TD
    prep["Parent prepares the agreed brief"] -->|Plan admitted| reserved
    reserved["Pending reservation"] -->|Verified binding| bound["Bound run, checkout held"]
    reserved -->|Eligible exact abandonment| closed["Owner closed, checkout released"]
    bound -->|Settled owner close| closed
    bound -->|Owner resume qualifies| successor["Successor attempt"]
    successor -->|Verified binding| bound
    bound -->|Native archive authorized| intent["Archive intent, both claims held"]
    intent -->|Conflicting observation| inspection["Inspection, both claims held"]
    intent -->|Matching proof| confirmed["Confirmed archive"]
    inspection -->|Matching fresh proof| confirmed
    inspection -->|Settled, owner accepts exact observation| resolved["Owner resolved, both claims released"]
    confirmed -->|Final settlement| released["Confirmed archive, both claims released"]
```

A pending or uncertain resume keeps the claim and predecessor evidence. A confirmation can be visible while final settlement is still pending. Read `checkoutReleased` for the release decision.

## Owner-driven continuation

Loop does not mutate open handoffs or dispatch successors in the background. Each phase runs as one stock Workflows run. When BB delivers the completion notice, the owning parent runs `bb openspec-loop advance <completed-run-id> --json`; Loop finds the current non-superseded saved acceptance for that exact run, attempt, phase, call and worker, applies the fixed transition table, and reserves at most one successor after the settlement and input gates. Repeated `advance` calls for the same run are idempotent.

The transition table is: Review `next`→Apply, Review `iterate`→Revise→Review, Revise `next`→Review, Apply `next`→Verify, Verify `next`→Archive, Verify `iterate`→Apply repair→Verify. `escalate` ends the run for the parent. Writers cannot iterate. Loop does not automatically retry failed calls, recover infrastructure failures, revise plans, or accept missing command exits. The parent reads the current status and uses only explicit `advance`, `resume`, `answer`, `stop` or `close` controls. Every launch still runs the launch gate in the [status reference](reference/status.md#launch-gate).

## Settlement

Ordinary resume, owner close, confirmed archive release and inspected resolution share the settlement proof. Loop checks the exact bound terminal run, its complete stock resume ancestry and every relevant call, worker and write grant. This includes hidden, archived and superseded workers, same-worker retries, unresolved corrective sends and stock restart continuations. Loop checks stock dispatch coverage, worker turns, queues, pending or resolving interactions, background work, terminal sessions, foreground commands and known processes on the pinned host.

A worker that failed without reporting a verdict, such as a Verify that lost its provider connection, settles from its recorded terminal failure. Loop needs the exact failed stock call attached to the worker with no stock result, the worker in `error/error`, one accepted request and failed turn that explain the call's error, and a provider-retry `decline` for that request that still matches when Loop rechecks. Archiving the worker is not required and Loop sends it no message, retry, stop, archive or unarchive command. Settlement grants no verdict. The failed call and its error stay on record, and Loop never uses their result as evidence. A stock result, a different or missing request, an unresolved retry, queued work, a live terminal, an unmatched foreground command, background work, a detached process, or evidence that changes during the check still blocks.

Missing, conflicting or incomplete evidence keeps claims held. Diagnostics identify the run, call, worker, task or process as available. An active task that disappears during inspection leaves the observed activity as a blocker for that check. The owning parent can inspect it with `bb thread background-tasks list <worker-id> --json` and recheck when evidence is available. The [review and repair guide](guides/review-repair-resume.md#recover-a-failed-verify) describes the explicit Verify-only owner action.

### Spec

- [Writer settlement before checkout release](../openspec/specs/openspec-change-loop/spec.md#requirement-writer-settlement-before-checkout-release)
- [Complete worker discovery for checkout release](../openspec/specs/openspec-change-loop/spec.md#requirement-complete-worker-discovery-for-checkout-release)
- [Background task identification during settlement](../openspec/specs/openspec-change-loop/spec.md#requirement-background-task-identification-during-settlement)
- [Worker turn coverage for settlement](../openspec/specs/openspec-change-loop/spec.md#requirement-worker-turn-coverage-for-settlement)
- [Stock dispatch coverage for settlement](../openspec/specs/openspec-change-loop/spec.md#requirement-stock-dispatch-coverage-for-settlement)
- [Final terminal-session inventory for settlement](../openspec/specs/openspec-change-loop/spec.md#requirement-final-terminal-session-inventory-for-settlement)
- [Settlement of unresolved corrective sends](../openspec/specs/openspec-change-loop/spec.md#requirement-settlement-of-unresolved-corrective-sends)
- [Settlement of automatic same-worker retries](../openspec/specs/openspec-change-loop/spec.md#requirement-settlement-of-automatic-same-worker-retries)
- [Settlement of stock restart continuations](../openspec/specs/openspec-change-loop/spec.md#requirement-settlement-of-stock-restart-continuations)
