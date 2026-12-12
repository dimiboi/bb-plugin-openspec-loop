# Design

## Context

The comparison lives in `app.tsx` (`sameChoice`/`sameRecord`, lines 26-30), which strict-compares the optional `serviceTier`. It has three callers: the unarmed `onChange` handler (warning gate, line 140), the pending-warning dedupe (line 144), and the All phases sameness check (line 167). The saved shape (`SavedPreference` in `src/phase-preferences.ts`) keeps `serviceTier` optional; `toSaved` drops an absent tier on save and `choose()` writes tier-less records, so tier-less records keep appearing by design. BB itself reconciles a tier-less value to the provider default tier on picker load, which is the `undefined → "default"` transition that trips the strict comparison. The tier remains inert for dispatch (`resolvedPreferences` drops it), so the fix is confined to reading-side comparison; no storage-format change is needed.

## Goals / Non-Goals

**Goals:**

- Treat a missing tier and the `"default"` tier as the same choice in every comparison, without changing what is stored.
- Keep warning on a genuine tier regression (saved non-default tier vs default replacement).
- Give the normalization a regression test, following the extractable-helper pattern already used for the pick guard (`src/pick-guard.ts`).

**Non-Goals:**

- Changing the settings UI, the warning copy, or the deferred use of the tier by Loop workers.
- Migrating stored records: tier-less records stay as written.
- Making `choose()` write a tier: once comparison is normalized, a tier-less Choose record is already correct and needs no warning-free round trip.

## Decisions

### Normalize at comparison, not at storage or display

Compare `serviceTier ?? "default"` on both sides in the record equality used by all three callers. Rejected alternatives:

- **Rewrite records on read** — would silently rewrite user settings and couples the plugin to BB's reconciliation timing; the spec requires keeping the saved selection as written. The comparison-only change leaves storage untouched.
- **Drop the tier from equality entirely** — would also compare the opposite drift (missing vs a non-default tier) as equal, hiding a real tier change. Normalizing only the missing case to `"default"` is the narrower fix and matches the SDK semantics for an absent tier on a tier-optional model.
- **Inline the normalization in `app.tsx` only** — one line, but untestable; this exact false positive shipped because the comparison sits inside UI code with no headless test seam. Extract the equality helper next to the preference types and unit-test it (`tests/*.test.ts` runs headless under `node --experimental-strip-types`).

### Display is unaffected — `describe()` stays as-is

The warning still renders the stored tier on the left (`…` when absent) and the replacement tier on the right. After the fix the tier-less-vs-default pair no longer reaches the warning, so no inspectable change is needed here; leaving `describe()` untouched keeps the diff minimal.

## Risks / Trade-offs

- [Risk] `"default"` as the missing-tier sentinel is an SDK convention; if a future provider uses another literal for "no explicit tier", the equivalence could drift. → Mitigation: keep the sentinel in one named constant used by the shared helper, not sprinkled across call sites, so a future adjustment touches one place.
- [Risk] The provider tier vocabulary may grow (new tiers); only missing-vs-`"default"` is normalized, any other mismatch still warns. → Acceptable: conservative in the direction of warning, which matches the out-of-date scenario.
- [Trade-off] Extracting the helper into `src/` is slightly larger than a one-line `app.tsx` edit; accepted because the regression test is the deliverable that prevents recurrence.
