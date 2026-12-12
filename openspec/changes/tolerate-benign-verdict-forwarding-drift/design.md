# Design

## Context

Phase clearance in `live()` (`src/loop.ts`) requires byte-equality between the previous stock result and Loop's recorded verdict, but workers return verdicts by copying Loop's accepted copy through a model, which paraphrases long values. See `proposal.md` for motivation and the delta spec for the normative rule; this document records only the technical choices behind it. Constraints: Loop's own record is authoritative for Archive (checks, verified snapshot, archive intent are all built from it); the workflow script consumes stock annotations (`reroute`, `retryable`) for routing; the direct-Verify checkpoint has a separate byte-exact requirement that must not change.

## Goals / Non-Goals

**Goals:**

- One shared canonical predicate used by both `live()` and `retriedCall`, so benign drift clears consistently everywhere the comparison is made.
- Keep every pinned tamper refusal green (changed kind, findings, evidence wording, wholesale-rewritten checks).
- Name the differing field in refusals without breaking the existing error sentence that tests pin.

**Non-Goals:**

- Fuzzy evidence or findings tolerance (evidence is the audit trail; paraphrase refusal is deliberate, with resume as the escape).
- Enforcing the hard-stop on refused clearance inside stock (stock does not gate agent execution on Loop clearance; the prompt line is the available lever).
- Changing `verifyRetryCheckpoint` (byte-exact by existing requirement).

## Decisions

### Canonical comparison in `live()`, shared with `retriedCall`

Replace the single `isDeepStrictEqual` with one predicate over (stock result, recorded result, previous phase). `kind` and `findings` exact; `evidence` exact after removing at most one leading `fingerprint + " "` from each side, only where that exact prefix is present — symmetric, because verbatim forwarding carries the prefix on both sides and clean Verify on neither, so a recorded-side-only strip would brick the common case. `scope` exact; `scopeReason` and `checks` use the abbreviation rule (same presence/length, per-index stock nonblank and contained in recorded). Alternatives rejected: per-phase verdict schemas (a trimmed check string passes schema validation, so case 2 survives); script-side normalization (the script never sees Loop's record); removing the guard (the script acts on stock verdicts, and kind/findings divergence is exactly what must refuse).

### Annotations are asymmetric: omittable, never inventable

`reroute` is compared only when the previous phase is Apply — outside Apply the script never reads it and Loop never sets it, so an invented value there is inert (this is the observed production case). On Apply, stock may omit `reroute` but may not add one Loop did not record: an invented `reroute` sends the script into an unrecorded, unbounded Revise→Review→Apply cycle with no owner decision and no revision-limit accounting, because `requireScopeAnswer` only fires on recorded decisions. `retryable` follows the same asymmetry (an invented `true` buys one unblessed script retry). `retriedCall` reuses the predicate and additionally requires the recorded side to carry `retryable: true`, so invented retries never enter Loop's retry accounting while genuine ones with abbreviated checks are recognized. Blanket-ignore was rejected for the Apply reroute exploit; blanket-exact was rejected because it re-bricks the legitimate original-submission shape.

### Error and prompt wording

Keep the existing refusal sentence as a prefix and append `at <field-path> (call <id>)`, so the three harness regex pins survive. Add the hard-stop line to the worker prompt in `src/workflow.ts` (stop, edit nothing, return blocked with the exact refusal).

## Risks / Trade-offs

- **Findings or evidence paraphrase still bricks** → Mitigation: deliberate; ordinary resume starts a fresh attempt whose first clearance has no predecessor, and settlement proof performs no result comparison, so recovery needs no migration.
- **Substring false-accepts** (e.g. a check shortened to a single word) → Mitigation: bounded, because Loop's recorded copy — not the stock copy — feeds Archive authorization, and the next worker's verdict is recorded independently; the count rule still refuses dropped or substituted entries.
- **`--verify-only` inconsistency** (abbreviated Apply passes clearance but fails the byte-exact checkpoint) → Mitigation: document ordinary resume as the path; verify-only is the opt-in fast path whose strictness is its point.
- **Disobedient workers** keep editing after a refused `begin` → Mitigation: hard-stop prompt line narrows the class; the guard still refuses at the next `begin`, and resume is the escape. No code lever exists without stock-side gating.

## Migration Plan

No migration. In-flight handoffs keep their pinned workflow source; new handoffs pick up the new comparison. Handoffs already bricked by benign drift recover via ordinary resume from the owning parent thread (never `--verify-only` unless the latest recorded phase is Apply). Rollback is a revert of the comparison; handoffs resumed under the new rule simply resume again under the old one.
