# Design

## Context

`readTree` walks sorted directory names and emits each entry as `{ path, mode, content }`. Verify hashes the JSON bytes of that ordered array. The host contract parses inventory entries as `{ path, content, mode }`. In `reconcile`, serializing the returned baseline directly can therefore produce different bytes for the same files. The empty array used at the start of the stock integration fixture has the same representation in both cases.

The handoff already records the verified digest, baseline, expected post-archive entries, inspection, and proven outcome. The root hold is keyed to the intent. Current status uses stock run state for open handoffs and skips stock history for closed ones.

## Goals / Non-Goals

Make the inventory digest stable across the existing storage and RPC boundaries. Keep the existing Verify digest, ordered tree traversal, entry values, intent schema and root ownership protocol. Work is confined to the Loop plugin, its reporting guidance and its tests. The stock CLI runtime and unrelated worker handoffs are outside scope.

## Decisions

1. **Reconstruct the existing Verify bytes by field name.** Share one main-spec digest helper between `host-evidence.ts` and `native-closeout.ts`. Map each entry in its existing array position to a fresh object with keys inserted in the order `path`, `mode`, `content`, then pass the array's JSON to the existing digest function. Use it in snapshot, planning capture/admission, intent preparation, persisted baseline verification and final main-spec consistency checks. Changing only the RPC schema would leave previously persisted objects sensitive to insertion order. Sorting keys or changing to tuples would produce a new Verify digest. Other evidence, including artifact, delivery, index and observation digests, has its own contract.
2. **Keep independent evidence checks.** Check the verified snapshot, checks and presence of both inventories, accepting an empty array as present. Identify missing proof by field. When the baseline and its verified digest are available, compare the re-encoded baseline to `verified.mainSpecs` and label the expected and observed values on disagreement. Compare the on-disk post-archive inventory with `intent.expected` by path, content and full mode. Include the concrete path and the values that differ, including expected and observed modes for a mode-only change. Report independently available discrepancies. Never substitute a digest of post-archive disk for the recorded pre-archive baseline.
3. **Derive the owner report from the handoff.** Present a top-level Loop disposition and inspection reason before execution details in status and parent completion reports. A stored success establishes confirmed archive. A closed, explicitly resolved inspection identifies owner resolution. An unresolved inspection takes precedence over stock success. Include the bound stock run status as a separate field, including after closure. If stock history is unavailable, identify that state and still return durable closeout evidence. Preserve existing status fields for callers and retain full differences, checks, paths and Git status. Apply the same reporting rules to a settlement inspection returned directly by resume. The parent skill and README should describe how to read these results.
4. **Exercise the production boundary.** Extend the disposable server/host integration fixture with populated canonical specs before intake, including an existing file carried through archive. Use separate fixture runs for normal confirmation and loss of the response after the move. Drive prepare, gate and observe via the installed plugin and the packaged native helper. Assert one live archive per case, excluding isolated validation copies. Check the durable outcome and the matching root hold directly or by an equivalent contention check. After a lost response, independently change content and mode on the expected tree in separate cases. Observe and retry recovery read-only, assert the path and discrepancy, check the hold, and count repeat invocations. Use focused tests for historical Verify encoding, missing proof, baseline mismatch and status precedence.

## Risks / Trade-offs

- A generic canonical JSON encoder can invalidate historical digests. Pin the original byte representation with a populated fixture and compare both capture-order and RPC-order input to that fixed expectation.
- Stock can finish before or after Loop records closeout. Read the disposition from the handoff and use stock history only for execution details.
- A real mode difference can leave the content hash unchanged. Test a permission-bit-only change with identical bytes. Preserve the existing task, Verify freshness, process settlement, lock, destination, delivery, index and consistent-read checks for both success paths.

## Migration Plan

Existing intents can be re-observed through the normal owner-authorized recovery path using the stored baseline and Verify digest. The change requires no evidence rewrite, automatic retry, hold cleanup or new invocation. Explicitly resolved handoffs keep their recorded disposition.
