# Design

## Context

`listWorkers` in `src/loop.ts` supplies both the shared settlement proof and `replacementGate`. Sorting each archive state into its own inventory makes membership depend on when the two reads occur. A live worker can be returned twice if it is archived between reads. An archived worker can be missed if it is unarchived in that interval. An earlier worker can be absent from the saved grants and stock call attachments. The batch metadata API can omit rows, so deciding from returned rows alone also loses evidence about listed workers. The reproduced failures come from controlled coordinator probes. The historical Archive assertion remains unexplained.

## Goals

Use the existing inventory, settlement and clearance paths to account for worker identity before granting authority or releasing claims. Keep the existing reservation path as the authority for overlapping advances.

## Decisions

### Read one mixed inventory

In `listWorkers`, use `projectId`, `originPluginId: "workflows"`, `includeHidden: true`, and explicit `limit` and `offset` for each read. Omit `archived` on the first page, subsequent pages, the empty-tail read and the membership witness. A change in archive state then leaves the worker inside the inventory scope. Keep inventory project-wide so existing checks can detect relevant workers whose environment conflicts with the pinned environment.

Keep the version check, duplicate and oversized page checks, empty-tail read and larger membership witness for a full first page. Compare witness IDs with the paged inventory. The witness detects pagination drift. A filter repeated across reads can exclude the same rows every time, so evidence for mixed membership and effective limits must come from the packaged interface. Dispatch and settlement still check live calls, saved clearance and writer grants, accepted outcomes, and known workers against their own evidence. The history-free path still checks every worker owned by the parent, including hidden and archived workers, and retains full history checks for reachable runs.

### Attribute listed workers before clearance

Index each metadata batch by thread ID and check the response against the requested IDs. Use the existing batch size. Duplicate or unexpected rows are conflicting evidence. Evaluate the inventory rows themselves so an omitted metadata row remains visible as a gap. Complete Workflows attribution has `workflowWorker: 1`, an `originThreadId` consistent with the BB lifecycle owner, and nonempty run and call IDs consistent with known stock bindings. Use the current live stock call and known call or worker identities where available. Worker status and a zero provider-retry count give no evidence of run attribution.

A listed worker is relevant when its BB lifecycle owner is the handoff owner, when metadata or known stock identity links it to the owner, run or call, or when those sources leave its relevance uncertain. A verified distinct lifecycle owner excludes an unrelated worker when there is no contradictory stock evidence. A same-owner worker with complete, consistent metadata for a different run can pass this gate, subject to the existing settlement checks for predecessors. A stock link to the current run for any other worker blocks clearance. Missing or invalid metadata for a relevant other worker, contradictory ownership or call evidence, and uncertain inventory coverage also block. The exact live-call check establishes the caller's attribution. The caller must be accounted for in the inventory, and any supplied contradictory evidence blocks.

Use the existing begin refusal and grant paths. The refusal identifies the worker and any known run or call before a grant can be saved. A clean Apply can proceed when the exact live call is established, all other relevant workers are accounted for, and the normal predecessor, workspace and permission checks pass. Two advances still compete through the existing reservation after settlement. Complete evidence allows one Apply when the only change during the reads is retirement of the settled Review worker.

### Qualify the packaged BB contract with a disposable probe

The published BB 0.52.0 bundle omits the archive predicate when `archived` is absent and passes the positive `limit` and `offset` through to the query. The batch metadata endpoint accepts up to 200 IDs and can omit IDs without usable metadata. Exercise the list and metadata calls through the production SDK route in a disposable instance of the same packaged release used in hosted verification. [Published package](https://registry.npmjs.org/bb-app/-/bb-app-0.52.0.tgz)

Prepare a stable set of known fixture IDs from creation records or the disposable database, independently of the inventory endpoint. Seed more than 201 eligible hidden Workflows workers, including live and archived workers, and known controls from another project and a different origin. Compare the returned ID sets, archive states, and counts against this independent expected membership. Exercise explicit limits of 199, 200 and 201 with eligible rows available, nonzero offsets including the tail, and the offset-zero witness at the expected total plus one. Verify that the witness returns exactly the original eligible IDs. Add one known eligible worker and repeat that witness at the same requested limit. The result must now include the extra ID and reach the limit, demonstrating that the earlier short response was complete. Confirm that a batch containing an ID without usable metadata can return fewer rows than requested. Record the package version, requests and observed counts and tear down the probe. The permanent regressions belong in the existing lifecycle harness.

## Risks / Trade-offs

- Archive state can still change alongside other activity or reorder a page. Keep settlement and coverage rechecks and hold claims when the evidence conflicts.
- A sparse metadata response can interrupt clearance when attribution matters. Leave the refusal available to the owner through the existing decision path.
- Coverage at a capped or uncertain effective limit needs independent proof. Preserve the supported-version check and refuse uncertain coverage.
