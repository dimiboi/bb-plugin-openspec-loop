# Proposal

## Why

The archived journal-stock-submissions increment made each launch durable, but a reservation whose launch reply was lost can only stay held. Nothing reconciles it from later stock evidence, and overlapping triggers are protected only by the dispatch comparison. Retry dispatches are known only when a worker obtains clearance. A replacement that fails before clearance disappears from status, and a reload can attribute the same dispatch differently. Later increments, automatic recovery and the background coordinator, depend on exact reconciliation and a stable dispatch record.

## What Changes

- Reconcile late stock evidence for a journaled submission using exact identity, predecessor and source checks. An in-flight resume whose outcome is unproven keeps its predecessor and stays held, with the missing evidence and a recheck action. Resubmission, abandonment and clearance are refused. An exact matching terminal notice reconciles that reservation once.
- When completion replay, a repeated advance and a manual resume overlap, reserve and dispatch at most one successor. A delayed trigger cannot advance a newer run or overwrite its evidence.
- Record each observed retry dispatch independently of clearance. Reconstruct the record from stock call, replacement and request histories, and deduplicate by run, call, worker and request where available. Status reports a dispatch that failed before clearance once, and distinguishes dispatched, cleared and completed work, also after reload. It distinguishes provider retries, stock replacements and Loop retries.
- Document the submission state and automatic step fields in the status reference.

Out of scope for this increment: quarantine, the background scheduler, automatic recovery, retry budgets and card changes. They come in later increments of the plan.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Stock workflow execution reconciles uncertain resumes and overlapping triggers. Automatic recovery steps in status record retry dispatches independently of clearance.

## Impact

Code: `src/stock.ts`, `src/loop.ts` and `src/handoffs.ts`. Tests: `tests/workflow.test.ts` and its shared harness. Docs: `docs/reference/status.md`. No schema migration beyond the JSON body, and no new dependency or CLI option.
