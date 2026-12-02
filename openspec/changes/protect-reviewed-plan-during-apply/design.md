# Design

## Context

The packaged workflow in `src/workflow.ts` uses the Apply stage for initial implementation and repairs. A repair receives findings directly from Verify or from the saved rechecks on resume. Today the shared prompt asks the worker to escalate “material revisions.” A worker can reasonably read that as permission to add a test summary. Loop compares the reviewed artifacts when the worker submits its result and detects even an appended paragraph.

## Goals / Non-Goals

Give implementers a clear edit boundary before they open the artifacts. The scope is the assignment text and its regression coverage. Filesystem permissions, result finalization, and changes to the approval workflow are separate concerns.

## Decisions

- Put the instruction in the shared Apply directions. A repair-specific reminder would miss the initial implementer, which can also append observations. Keeping one instruction covers direct and resumed repairs while preserving the dedicated Revise assignment for authorized plan edits.
- Name the exception precisely. The worker may change an existing task marker from `[ ]` to `[x]`. Task descriptions, new tasks or sections, design explanations, proposal text and spec deltas are all reviewed content. Code, tests and product documentation required by the approved plan remain implementation work.
- Use the existing phase result for implementation notes, repair details and test evidence. When the approved plan itself needs revision, submit a blocked result with the proposed revision and a plan-revision decision before editing. The owner can then send the change through Revise and independent Review.
- Exercise the packaged workflow through the existing trace helper in `tests/workflow.test.ts`. Check the prompt received by the worker for each assignment type. A source-string check alone would miss instructions omitted during prompt assembly.

## Risks / Trade-offs

A worker can disregard a prompt. Loop's existing comparison of the reviewed plan remains the enforcement point. Regression assertions should check the editing exception, evidence destination and escalation instruction while allowing editorial changes to the surrounding prompt.
