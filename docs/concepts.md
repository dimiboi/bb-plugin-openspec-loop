# Loop concepts

A **handoff** tracks one change from plan admission to closeout. A **run** does one phase. For example, a clean delivery uses four runs under one handoff. If Review sends findings to Revise, the repair and the next Review each get their own run. See [which ID to use](guides/follow-progress.md) at each step.

## Terms

| Term | Meaning |
| --- | --- |
| Preparation | Owner-scoped reservation for writing the agreed brief into native artifacts. Its ID becomes the handoff ID when start admits that plan. |
| Handoff | Durable Loop record for one named OpenSpec change. Holds the pinned workspace, current attempt, owner decisions and delivery evidence. Its ID stays stable across resumes. |
| Attempt | One durable reservation with its own Loop run ID. Advancing to another phase or explicitly resuming settled work creates a new attempt. |
| Run | The execution recorded for one Loop attempt. It can be inspected before worker attachment and after completion. |
| Worker | BB thread Loop spawns for one phase. Clearance depends on the pinned assignment and verified attachment. |
| Owner and parent | The owner is the person who directs the change. The parent is the originating BB project thread that owns the handoff and acts within granted authority. |
| Checkout claim | The preparation or open handoff's exclusive ownership of the canonical Git worktree root on its BB host and plugin database. |
| Archive intent and hold | The recorded intent pins the expected native closeout and its destination before the archive invocation. Its hold protects the physical main-spec root, including when separate worktrees share a planning store. |
| Settlement | Proof that the bound run, its predecessor runs and their writers are accounted for and have stopped work relevant to the handoff. |
| Disposition | Loop's recorded closeout verdict. See [Status JSON](reference/status.md) for its values and their separate execution status. |

## Handoff states

```mermaid
flowchart TD
    prep["Parent prepares the agreed brief"] -->|Plan admitted| reserved
    reserved["Pending reservation"] -->|Verified binding| bound["Bound run, checkout held"]
    reserved -->|Eligible exact abandonment| closed["Owner closed, checkout released"]
    bound -->|Settled owner close| closed
    bound -->|Advance or resume qualifies| successor["Successor attempt"]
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

A complete delivery commissioned with `start --continue-phases` can progress from Review to Apply to Verify to the Archive worker with no routine parent calls between phases. A fresh successful completion, observed at worker settlement or just after the original launch, can trigger one fixed successor. Loop checks the saved acceptance, independent evidence, worker settlement, permissions and workspace before continuing. Bounded checker findings can lead to repair and a fresh independent check.

BB sends the parent a completion notice for exceptions and final closeout, or for each phase without the grant. The parent runs `bb openspec-loop advance <completed-run-id> --json` for that notice, even if a newer phase is already visible. Repeating the same ID cannot start a second successor. A missed event can require explicit recovery. Reload, inspection and cleanup cannot start work.

One preview follows the handoff. It shows Review, Apply, Verify and Archive as four headings. Each heading keeps its attempts in predecessor order, including revisions, repairs and failed launches. Expanding a heading keeps its evidence in view while the current phase moves on. Two deliveries of the same change have separate views.

Loop matches the saved acceptance to the exact run, attempt, phase, call and worker. It checks that the acceptance is still current, the workspace matches and the previous work has settled. A completed worker turn also needs the saved phase acceptance before a successor can start.

- **`next` or `iterate`** follows the [phase table](reference/phases.md#three-destination-outcome) if the [launch gate](reference/status.md#launch-gate) allows it.
- **`escalate`, a failed call or a blocked gate** leaves the parent to [inspect the evidence and handle decisions](guides/review-repair-resume.md). A failed execution can still have an accepted result. Inspect the exact call before requesting recovery.
- **Archive** uses [disk evidence and settlement](guides/close-out.md). Confirmation and checkout release are separate observations.

## Who decides and what changes

The parent compares available options with the agreed brief, accepted plan, evidence and latest authorized answers. It can correct the means within scope. For example, an omitted test for agreed reconnect behavior can lead to a routine plan revision. Choosing new reconnect behavior requires explicit human direction. The parent presents the decision in [the owning conversation](guides/follow-progress.md#answer-in-the-composer). Loop retains the response there for the parent to interpret. A submitted form, a recorded resolution and a worker receiving the answer are three separate events. Native permissions stay in BB.

The worker can propose an artifact change or clarification under either authority. The parent records who answered, interprets the answer and chooses `continue` under existing terms or `revise` to correct the plan. Loop checks the [exact decision set](guides/review-repair-resume.md#resume-with-all-governing-decisions) and reserves one eligible successor. An answer alone starts nothing. A separate observation of plan or canonical drift can still require human direction.

A clarification returns to the affected phase on a fresh call if its prerequisites still hold. Plan revisions go through Revise, independent Review, Apply revisiting affected completed work and fresh independent Verify. An implementation repair keeps a valid plan review. Earlier findings, attempts and grants remain available in the same history.

## Settlement

Decision and ordinary resume, owner close, confirmed archive release and inspected resolution share the settlement proof. Loop checks the current attempt and its retained predecessor chain against every recorded worker and write grant. It accounts for the original BB request and turn and any further dispatches, including provider retries and host-daemon continuations. It checks queues, interactions, background work, terminal sessions, foreground commands and processes on the pinned host.

Loop discovers hidden, live and archived Loop workers in a project-wide inventory. It checks page boundaries and membership again before granting authority or releasing a claim. A worker remains in scope when its archive state changes.

BB 0.52.0 rejects thread-scoped terminal queries for deleted workers. Its environment and host queries cover threadless terminals. Loop reads the exact worker's teardown and terminal evidence from BB's registry in read-only mode. While the worker's deleted record survives, Loop requires completed storage teardown on the pinned host and an exit code for every recorded terminal. BB can mark a terminal exited as soon as it sends the close request. That status alone leaves the claim held.

Loop records the same proof at BB's pre-purge checkpoint while the worker and terminal rows still exist. After purge, both settlement passes require that saved proof. If Loop missed the checkpoint, terminal records have aged out, or the registry is unavailable, the claim stays held. Other worker, dispatch and process checks still apply. Use Loop status to inspect the diagnostic.

A failed worker can settle without a verdict. For an error-state worker, Loop needs the exact failed request and turn and a provider-retry decline that still matches when rechecked.

A restart can leave the worker in the same `error/error` state after BB interrupted its turn. Loop treats that state as eligible for the remaining checks only when the saved completion carries a restart cause that the retained BB history still proves for the exact request and turn. The error state never settles the worker alone. Cleanup may archive an inactive worker once, but the archive reply is not a witness. Resume and release still require every delivered, queued and possible later request to be accounted for, closure of the provider retry and host-daemon restart continuation with fresh BB evidence of retirement, a quiet queue and event tail, and no active command, interaction, task, terminal or process. A missing piece names the run, call and worker, retains the claims and records no decision, reservation, launch or release. An extra request, an unresolved retry or a continuation whose settlement remains uncertain keeps the checkout held. Loop reports a provider cause only when it can link the error to the original request and turn.

A proved rejection before spawn accounts for the workerless attempt. It still requires settlement of every predecessor and the applicable close or resume checks. An uncertain dispatch stays held across reload.

A denied command can settle when BB's waiting and denied events match the exact approval's command and working directory and the turn shows no execution. The permission blocker stays visible and continuation still requires explicit owner action.

Missing, conflicting or incomplete evidence keeps claims held. Diagnostics identify the run, call, worker, task or process as available. An active task that disappears during inspection leaves the observed activity as a blocker for that check. The owning parent can inspect it with `bb thread background-tasks list <worker-id> --json` and recheck when evidence is available. The [review and repair guide](guides/review-repair-resume.md#recover-a-failed-verify) describes the explicit Verify-only owner action.

### Spec

- [Writer settlement before checkout release](../openspec/specs/openspec-change-loop/spec.md#requirement-writer-settlement-before-checkout-release)
- [Complete worker discovery for checkout release](../openspec/specs/openspec-change-loop/spec.md#requirement-complete-worker-discovery-for-checkout-release)
- [Background task identification during settlement](../openspec/specs/openspec-change-loop/spec.md#requirement-background-task-identification-during-settlement)
- [Worker turn coverage for settlement](../openspec/specs/openspec-change-loop/spec.md#requirement-worker-turn-coverage-for-settlement)
- [BB dispatch coverage for settlement](../openspec/specs/openspec-change-loop/spec.md#requirement-bb-dispatch-coverage-for-settlement)
- [Final terminal-session inventory for settlement](../openspec/specs/openspec-change-loop/spec.md#requirement-final-terminal-session-inventory-for-settlement)
- [Settlement of automatic same-worker retries](../openspec/specs/openspec-change-loop/spec.md#requirement-settlement-of-automatic-same-worker-retries)
- [Settlement of BB restart continuations](../openspec/specs/openspec-change-loop/spec.md#requirement-settlement-of-bb-restart-continuations)
