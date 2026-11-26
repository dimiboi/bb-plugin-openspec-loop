# Proposal

## Why

Running one OpenSpec change across BB child threads currently requires someone to relay findings, restart the right worker, check what was verified, and notice when a child is waiting. Automating those handoffs lets the change owner spend their time shaping the change and deciding questions that affect it.

## What Changes

- Introduce a headless plugin for a single change in an existing BB change thread. Explore stays conversational, with optional focused probes. An explicit owner instruction in the parent thread starts the agreed scope through archive. The MVP supports the built-in `spec-driven` schema in a local root or in a writable store paired with a confirmed implementation checkout.
- Coordinate four reusable child threads in the parent's environment under BB's inherited permission policy. Pair a plan author with an independent reviewer, then an implementer with an independent verifier. Return findings to the original writer and require a clean verdict on the current work before advancing.
- Expose start, status, resume, and stop through the trusted BB CLI and a bundled parent-thread skill. Retain pending decisions and confirm that in-flight dispatch, queued work, and known background writes have settled before releasing a stopped run's workspace.
- Bring scope decisions and stalled loops to the parent and use BB's original interactions for native questions and approvals. After verification, check the archive destination and verify sync against a recorded main-spec baseline. Confirm the archive, recheck delivery evidence after the move, and retain the final report until BB delivers it to the parent. Git commits require a separate request.
- **BREAKING** Replace the scaffold's example todo commands, RPC, sidebar page, setting, and skill.

## Capabilities

### New Capabilities

- `openspec-change-loop` owns the lifecycle of one parent-directed run, its child handoffs, independent checks, and verified archive.

### Modified Capabilities

## Impact

The work affects the plugin manifest, TypeScript backend, bundled skill, packaging, and usage documentation. Workers use the installed OpenSpec workflows and CLI in the target environment. Run state lives in BB. Planning files and implementation stay in their resolved workspaces. The existing OpenSpec viewer can be used alongside this plugin. A dashboard, configurable workflow graph, extra code-review stage, and release or merge automation are outside this MVP.
