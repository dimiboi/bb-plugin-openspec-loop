# Proposal

## Why

Two fresh Archive workers in `thr_v8p3wfwn4h` called `observe` before an archive intent existed. Both received `Unexpected phase operation`. The assignment asks the worker to infer its next step even though Loop already knows whether it has recorded an intent.

## What Changes

- Give every cleared Archive worker one explicit `nextAction` based on the persisted handoff. A fresh worker receives the installed foreground helper instruction and its handoff and attempt. A worker with an existing intent receives only the observation instruction.
- Let a cleared fresh worker recover from an early `observe` in the same call. Return the helper action and its reason with zero writes.
- Align the Archive prompt, installed skill and fixture around that response. After process settlement, submit the confirmed archive and checks or the inspection report directly to stock Workflows.
- Exercise the two paths on one candidate build, counting actual native archive invocations and checking the durable disposition. Start each test handoff on that build and preserve holds belonging to prior runs.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains a worker-facing contract for selecting the next Archive action and reporting the outcome.

## Impact

The change affects the Archive response from `openspec_loop_phase`, generated workflow instructions, the packaged Loop skill and stock integration tests. The foreground helper continues to use the existing authorization, freshness and native closeout checks. This is a separate change based on `4cdc54b`.
