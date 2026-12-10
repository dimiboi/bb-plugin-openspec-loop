# Design

## Context

Every phase assignment built in `src/workflow.ts` shares one begin-clearance sentence. It asks the worker for "the effective writable roots or unrestricted policy provided to this worker". `confirmWritable` in `src/host-workspace.ts` keeps the absolute, existing roots, resolves their real paths, and checks the pinned checkout and then the planning root. A path fails when no reported root contains it, unless the worker reported `unrestricted`. The refusal names only that path. Motivation is in proposal.md.

## Goals / Non-Goals

**Goals:**
- A worker that follows the assignment reports a scope that covers the pinned checkout on its first begin call.
- A worker refused for writable scope can correct its report in the same call from the refusal text alone.

**Non-Goals:**
- Changing which roots must be covered, the check order, the pinned-path check or the filesystem access check.
- Deriving write access from BB evidence instead of the worker's report.

## Decisions

### Name the working folder in the assignment

The shared sentence tells the worker to report its working folder, which is the pinned checkout, plus every additional writable folder it was given, such as a registered store's folder. It reports `unrestricted` only when its permission policy has no folder limit. Loop already proves the worker runs in the pinned environment, so its working folder is the checkout. The worker can state this without inspecting its sandbox.

*Alternative:* add the checkout to the reported roots on the host. Rejected, because the report would then no longer reflect the worker's own policy, and that is the deferred BB-evidence approach the proposal leaves out of scope.

### Make the refusal say what to send instead

The refusal keeps the phrase "writable scope", so existing tests and status readers still match it. It names the first missing root and lists the roots the worker sent, or says none were sent. It then repeats the reporting instruction from the assignment. The list shows the roots as the worker sent them, before filtering and real-path resolution, so the worker sees its own report.

*Alternative:* list every missing root at once. Rejected to keep the existing check order and a single throw site. Once corrected, a second call names the next root if one is still missing.

## Risks / Trade-offs

- [A worker with a narrower sandbox than its working folder now claims the checkout] → `confirmWritable` still checks filesystem access on both roots, and an editing worker that cannot write fails at its first edit as it does today.
- [Installed plugins keep the old wording until updated] → The proposal's workflow follow-up updates the installed plugin after archive.
