# Design

## Context

Before this change, `src/loop.ts` returns an `archive` sentence at begin and handles `observe` only when the handoff has an intent. An early observation falls through to the generic result handler. The generated prompt in `src/workflow.ts` gives Archive the ordinary phase-result instruction alongside its closeout instruction. The stock worker fixture branches on a copy of the intent in the submission arguments.

## Goals / Non-Goals

Give a worker enough information to take one action immediately and recover from the reported ordering mistake within the same call. Keep native execution in the packaged helper and proof of completion in the settled observation. Database migrations, hold resolution and deployment into running handoffs are outside scope.

## Decisions

1. **Select the action at clearance.** Replace the Archive-only prose field with one discriminated `nextAction` object. On a fresh handoff use `kind: "run-helper"` with the foreground instruction and exact handoff and attempt. With a recorded intent use `kind: "observe"` with the observation instruction alone. Use the persisted handoff for both branches. A submission argument describes the handoff at launch and can be stale by the time the worker acts.
2. **Reuse the fresh action for an early observation.** After validating the live assignment, matching clearance and fresh-path evidence, return the same helper action with a reason explaining that an intent has yet to be recorded. Return before any host mutation, record update, native call or finish operation. Selecting the action grants no native write authority. The installed helper still obtains archive information, checks the pinned target and obtains authorization from the live native process. The existing final gate and atomic reservation protect the interval between clearance and execution.
3. **Give Archive its own completion instruction.** The Archive prompt and packaged skill direct the worker to follow only the returned action, resolve the installed helper (including a packaged skill resource) for `run-helper`, then observe after the foreground process settles. For `observe`, skip helper execution. Preserve existing handling of an active or unaccounted-for process. Use the persisted observation from `records.finish` to submit `done` with archive path and checks, or `blocked` with the inspection report, directly via `bb_workflow_result`. A separate Loop `result` call would duplicate completion and can fail on an already closed handoff.
4. **Exercise the actual worker boundary.** Drive `tests/fixtures/agent.mjs` from the returned discriminator and arguments. Extend the existing isolated stock fresh case to issue an early observation, capture the correction and continue under the same worker identity. Use the lost-response recovery case for a begin with an already persisted intent. Count live native process entries via `count-native.mjs`. A helper launch count would miss a repeated native invocation inside a helper.

## Risks / Trade-offs

- A worker could infer intent from the prompt again. Assert the Archive-specific prompt and exercise both branches through the installed candidate.
- A zero exit or a moved directory alone could conceal incomplete closeout. Compare the durable outcome, path, checks, expected spec inventory and hold disposition. Retain the content and mode mismatch coverage for inspection.
- A new worker could select the right action on an old held handoff while mixing versions. Seed fresh and recovery tests on the same candidate revision and use isolated BB data. Leave existing production holds with their owners.

## Migration Plan

Ship the response, prompt, packaged skill and fixture together. Identify the candidate revision used for both integration cases. Start and finish each evidence run on that candidate. If the candidate fails, preserve any unresolved intent for inspection and use a separate new run to test a corrected candidate.
