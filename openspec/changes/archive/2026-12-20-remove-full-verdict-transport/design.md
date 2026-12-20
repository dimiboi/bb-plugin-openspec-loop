# Design

## Context

New submissions already pin a transport: a full run uses `receipt-v1` and a single-phase step uses `ack-v1`. A submission with no transport falls back to the full-verdict contract in three places:

- the workflow script's `valid` and `assess` functions, including the progress key built from `evidence.split(" ")[0]` and the findings;
- `acceptanceMismatch` in `src/loop.ts`, through `canonicalMismatch` and `stripFingerprint`, or the strict deep-equal used by the direct-Verify checkpoint;
- the `receipts` parameter of `loop()`, which only the test harness sets to `false`.

The coordinator test harness defaults to `receipts = false`, so most coordinator tests run on the full-verdict contract. A probe that flipped that default made 80 of the first 311 `tests/workflow.test.ts` results fail and left one test hung waiting for a copied verdict. The failures fall into three groups:

- tests of full-verdict comparison itself, such as benign drift, invented annotations and changed checks or evidence;
- tests whose fixtures hand-build a full verdict as the stock result;
- tests of behaviour that doesn't depend on transport, which only used full-verdict fixtures.

## Goals / Non-Goals

**Goals:**

- No production or test path accepts, compares or normalises a copied verdict for a non-Archive phase.
- Checker progress depends only on Loop's typed `stop` decision.
- Every behaviour that doesn't depend on transport keeps its test coverage, now under receipts or acknowledgements.

**Non-Goals:**

- Archive's `observe` forwarding and its schema.
- The `coordinatorVersion` marker.
- Merging `ack-v1` and `receipt-v1` into one receipt format.

## Decisions

**Derive the transport from the run shape, not from a pinned field.** A run with `step` set uses acknowledgements and a full run uses receipts. The `resultTransport` field, the `receipts` parameter and the harness flag go away. The alternative is to keep the field and make it required. That still leaves a value to check and a fallback branch to write. With no saved submissions to honour, the field carries no information.

**No migration.** The plugin is in active development and has no production users. Handoffs started by earlier versions are abandoned, not migrated or finished, and no code or scenario exists for them.

**Convert tests by intent, not mechanically.**

- Delete tests whose only subject is copy comparison: benign drift, invented annotations, abbreviated checks, `scopeReason` trimming, and changed evidence, checks or scope on a copy. The removed requirements own them, and receipt mismatch tests already cover altered or substituted results.
- Convert tests that assert workflow behaviour (revision routing, retries, direct Verify, settlement, Archive gating) to the receipt harness. Assert the same outcome through the issued receipt.
- When a test asserted that a changed full verdict refuses, keep an equivalent receipt-tamper assertion if no existing receipt test covers that path.

**Keep the direct-Verify checkpoint strict.** With `strictLegacy` gone, the Apply predecessor check in `verifyRetryCheckpoint` uses the same receipt or acknowledgement comparison as every other predecessor check.

## Risks / Trade-offs

- [A converted test loses its original assertion and passes vacuously] → For each converted test, check that the test fails when its key guard is disabled, or that it asserts on a specific refusal or route.
- [The hung test hides more failures behind it] → Run the full coordinator suite with per-test timeouts during conversion, and record the complete failure list before converting.
- [The receipt path has never run in a real delivery] → Keep the packaged `fresh` and recovery stock cases in final verification. The owner watches the first real delivery after installing.
