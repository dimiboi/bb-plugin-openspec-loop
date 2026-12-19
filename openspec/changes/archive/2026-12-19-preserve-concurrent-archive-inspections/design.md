# Design

## Context

The owner and background reconciliation can both observe disk after proving writer settlement for an open intent. Currently `reconcileIntent` catches every failure of `records.finish`, loads a new row and continues on any inspection or outcome for that intent. In the failing case the other observer has saved success but has yet to release the holds. The stale observer sees an implementation difference, loses the write race, then releases the winning row anyway.

## Goals / Non-Goals

**Goals**

Keep the original conflict diagnostic and both holds for the losing observer. Allow simultaneous readers of identical inspection evidence to report the same owner action without a false settlement error.

**Non-Goals**

Leave release proof, the authority of a later fresh read, owner resolution, native invocation, phase receipts and recovery unchanged. Keep shared persistence semantics outside archive observation intact.

## Decisions

1. **Check the saved row inside the archive finish transaction.** Read the persisted row for the expected handoff, check the peer hold and require an open, unconfirmed record with the matching intent. Preserve the ordinary write for a current snapshot. When the snapshot has changed, return the saved row without writing only if the proposed result is an inspection and that row equals the expected persisted handoff with just that inspection substituted. Compare the entire inspection and every other persisted field, including attempt and intent, with structural equality of persisted values so key order does not matter. Apply the same field rules as the ordinary snapshot check: ignore the independently written `reconciliation` and `quarantine` records, which a background pass writes or clears between an observer's read and write. Comparing them would make an owner observer holding a stale note fail on bookkeeping alone and reintroduce the spurious settlement error. The inspection itself is the one field the exception substitutes, so it is compared in full. Leave unrelated callers alone. Comparing only the intent ID or observation digest misses conflicting evidence.
2. **Propagate failures through existing reporting.** Remove the catch and read-back around `finish` in `reconcileIntent`. Let the existing outer handler report conflicts and storage errors as settlement blockers. A report may display the winning disposition alongside a blocker. The stale observer must never use it to release. Reading again after a thrown write cannot distinguish a duplicate from an unrelated storage failure. A normal successful write still requires renewed settlement before release. A later fresh observation may confirm a previously inspected archive under the existing rules.
3. **Force the race without timing assumptions.** Use the Archive close fixture and reserve an intent. Capture the held record. In the observation hook, persist success from that record and return a conflicting inspection for the same intent. Query owner status once. Assert the conflict, open checkout and exact spec-root hold before any fresh status can release. Swap the results for the reverse order. Include differing and identical inspections, an identical inspection while a background `reconciliation` note is written or cleared, state and intent changes, and an injected persistence failure with saved evidence present. Assert the winning row's archive evidence survives. Exercise successful settlement separately.

## Risks / Trade-offs

- A stricter comparison can reveal real concurrent changes. Keep the conflict observable and let the existing fresh status path reassess. Test that identical concurrent inspections retain the owner-facing reason and report no settlement error.
- A broad retry could hide a database failure. Propagate the original error and retain the existing packaged content assertion unchanged.

## Migration Plan

No stored format changes. Existing open records use the corrected transaction on their next observation. Reverting the correction would reintroduce the race.
