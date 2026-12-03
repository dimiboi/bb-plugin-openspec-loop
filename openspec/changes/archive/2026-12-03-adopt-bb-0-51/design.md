# Design

## Context

`src/stock.ts` already decodes errors on both run and call records. The open-handoff path in `src/loop.ts` combines the run phase with the last call’s child and falls back from the run result to that call’s verdict. The close path already records the two levels separately. The regression fixture for an Archive dispatch failure exercises this distinction only after owner closure.

Settlement currently reads every Workflows thread in the project in one SDK call and then reads metadata in batches of 200. Stock recovery can replace the child on a call without incrementing its retry count. A worker known only from Workflows metadata can therefore matter even after the recorded child is idle.

## Goals / Non-Goals

The same parent report should explain a failure on demand and on completion. Checkout release must remain safe for existing handoffs and for multi-page projects. BB continues to own execution, retries and task control. Multi-repository handoffs and a new UI are outside this change.

## Decisions

### Report run and call evidence separately

Expose the stock run error along with the run phase. Give the last call its own ID, phase, child, result and error, using the existing owner-closure field meanings. Keep existing JSON fields for consumers and use the explicit run and call fields in the parent skill. Never infer the worker responsible for a failed dispatch from a previous successful call. Identify a dispatch without a worker only when history establishes it. With missing history, report unavailable stock evidence and use previously persisted closure evidence under its original attempt. A stock success with a blocked Loop verdict still leads with Loop’s disposition.

### Prove membership when discovery spans pages

Use the existing project and Workflows-origin filters, include hidden threads, and include both archived and active records. Read thread pages with an explicit limit of 200 and offset, and read metadata in batches of at most 200 IDs. Check all terminal predecessors, recorded writer grants, retry counts and metadata-only replacements. A lookup restricted to recorded child IDs would miss superseded workers. Filtering by ordinary parent thread also misses workers that stock linked through lifecycle ownership.

Accept a short first page as a complete membership read only when the effective limit is established and the response falls below it, or independent evidence proves the response covers the complete filtered inventory. For a multi-page scan, an offset has no snapshot token in BB 0.51.0. Two matching counts or a sequence of distinct IDs can conceal a skipped row. Request the same filtered list from offset zero with an explicit limit of the number of distinct IDs collected plus one. Accept this witness only if it establishes complete membership under the same rule as the first page and contains exactly the discovered ID set. Check the returned workers’ activity and identity using that complete observation. A changed set, duplicate IDs, an incomplete query or a conflicting witness makes this settlement attempt inconclusive. Preserve all detailed worker, queue, interaction, foreground-operation and host-process checks before the existing transactional release.

The witness can be as large as the matching project inventory. BB 0.51.0’s verified SDK route honors the supplied positive limit. For another host version, use a verified contract for that version or an authoritative effective limit for the request. Apply a known cap when evaluating whether either response is short. Independent evidence may instead establish complete membership, for example through a snapshot-bound enumeration over the same filters. An unknown effective limit, or a response at that limit, leaves truncation possible regardless of how many IDs match. Without independent completeness evidence, report a coverage blocker, retain the checkout claim and any archive hold, and allow a fresh owner check.

### Name the background task at the point where settlement blocks

When any BB background-task count that blocks settlement is positive, query `threads.experimental_backgroundTasks.list({ threadId })`. This includes `activeBackgroundCommandCount`, `activeBackgroundAgentCount` and `activeWorkflowCount` for local workflow tasks. Include each matching task’s item ID and description alongside the run, call and worker. An unknown count remains a coverage blocker. If the task ends or the detail lookup fails during inspection, report the observed activity and leave release to a fresh settlement check.

During the release recheck, read `threads.experimental_backgroundTasks.list({ threadId })` afresh for each worker, even when inventory counts are zero and the worker remains idle. The BB 0.51.0 route lists open commands, agents and local workflow tasks. The worker detail route reports only the background-agent count, and the foreground event check covers different items. Attribute activity observed by either recheck read before reporting a generic busy-worker error. A failed, incomplete or conflicting read leaves settlement uncertain. Keep the checkout claim and any archive hold when the recheck finds activity or cannot establish coverage. A successful empty task list is one part of release proof. All existing worker and process checks still apply.

Use the same diagnostic for refused close, inspected resolution, and owner status during archive settlement. For an open terminal handoff before archive intent, ordinary status can perform the read-only settlement checks to explain a blocker. It must leave the handoff open. Keep active launch receipts cheap by leaving the release recheck to settlement paths.

### Raise the minimum and preserve recovery semantics

Set the manifest floors to BB 0.51.0 and SDK 0.6.216, pin the development dependency and update the lockfile. Refresh version-specific wording in the parent skill, workflow prompt and documentation. Old handoffs retain their original source digest, attempt and stored evidence.

The resume rejection guard currently recognizes only version 0.50.1. In the shipped 0.51.0 Workflows handler the exact predecessor/environment mismatch is checked before run insertion. Verify that contract in the disposable stock fixture, then recognize the verified 0.51.0 response under the existing exact-reservation transaction. Treat an unknown version or ambiguous failure as pending unless BB supplies equivalent evidence. Raising the minimum alone gives no authority to restore a predecessor after an uncertain submission.

## Risks / Trade-offs

- A large or changing project can make the membership check expensive or inconclusive. Return the specific failed check, preserve the claims and allow another owner observation. Keep large list responses internal.
- A task description or provider error can be missing. Preserve the observed IDs and status, and label unavailable evidence. The owner’s report must distinguish a disappearing task from confirmed settlement.
- Updating the archive prompt changes the workflow source hash. Exercise inspection of a pre-upgrade handoff against its saved binding and the existing owner-resume path before release.

## Migration Plan

Exercise the packaged plugin against stock BB 0.51.0 before rollout. The reporting changes require no database conversion. Existing saved closures remain inspectable after history expiry. If rollback is needed, keep the same plugin database and use the prior build on its supported host after active work settles.
