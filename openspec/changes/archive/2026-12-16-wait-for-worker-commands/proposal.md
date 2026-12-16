# Proposal

## Why

In a real project run, an Apply worker started the full unit suite and the stock matrix in the background, because together they ran longer than the agent's 10-minute limit for one foreground command. It then ended its turn to wait for them. A workflow worker never gets a later turn, so stock received the waiting message as the final answer, failed to parse it and sent a corrective turn. In that turn the worker had to report while its tests were still running. It reported a retryable block, and Loop started a fresh Apply worker. The work was already done, so the retry repeated about 25 minutes of it. The worker prompt says "Run commands in the foreground", but it does not say what to do when a command cannot finish within the foreground limit. Nothing in Loop stops a worker from reporting while its own commands are still running.

## What Changes

- Review, Revise, Apply, Repair and Verify worker instructions say what to do with a command that cannot finish in the foreground. The worker splits it into smaller foreground commands, or waits for it inside the same call. It never ends a turn before submitting its workflow result. A command it cannot wait for is stopped first, and then the worker reports blocked and names it.
- When the calling worker still has live background tasks, Loop refuses its phase `result` with a correction that names them. Loop records nothing for the refused attempt: no verdict, no automatic retry and no owner decision. The worker waits for the tasks, or stops them, and submits again in the same call.
- The contributor verification guide shows how to run the stock matrix one case at a time in the foreground.
- Workflow tests cover the incident and the normal path.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: adds two requirements. Workers report only after their own commands exit. Loop refuses a phase result while the calling worker has background work.

## Impact

- `src/workflow.ts`: shared worker prompt text.
- `src/loop.ts`: the phase `result` handler checks the calling worker's background tasks before it records anything.
- `docs/reference/phases.md`, `CONTRIBUTING.md`: operator and contributor docs.
- `tests/workflow.test.ts`: regression and success-path tests using the existing background-task hook in the shared harness.
- No change to handoff records, stock transport, settlement proofs or retry routing.
