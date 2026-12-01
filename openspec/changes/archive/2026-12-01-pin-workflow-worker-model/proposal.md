# Proposal

## Why

OpenSpec Loop currently inherits the parent thread’s model and reasoning for each worker. Pinning workers to GPT-6.2-Sol gives the owner a consistent model for execution and independent checks across parent threads.

## What Changes

- **BREAKING** Workflows submitted with the updated Loop spawn every live phase worker through Codex using `gpt-6.2-sol` with `medium` reasoning. The worker host must offer that selection.
- Resolve phase skills for the worker provider, including when a parent uses another provider.
- Use the same selection when an owner resumes an earlier handoff with the updated workflow. Preserve stock history and Loop’s recorded evidence and recovery checks.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` pins the model and reasoning for stock workflow workers and prepares their phase skills for Codex.

## Impact

The change affects the packaged workflow, Loop’s start and resume skill selection, and the stock integration fixture. BB continues to manage worker permissions and execution.
