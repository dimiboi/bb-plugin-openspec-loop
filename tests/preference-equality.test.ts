import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_TIER, sameRecord } from "../src/preference-equality.ts";
import type { SavedPreference } from "../src/phase-preferences.ts";

const base: SavedPreference = { provider: "fixture", model: "fixture-model", reasoningLevel: "high" };
const tierless = base;
const reconciled: SavedPreference = { ...base, serviceTier: DEFAULT_TIER };

test("a tier-less saved selection reconciled to the default tier is the same choice", () => {
  assert.equal(DEFAULT_TIER, "default");
  // Warning gate (app.tsx onChange): no Pending entry, since the pair compares as the same record.
  assert.equal(sameRecord(tierless, reconciled), true);
  // Pending dedupe: an unchanged warning pair must not re-render.
  assert.equal(sameRecord(tierless, tierless) && sameRecord(reconciled, reconciled), true);
  // All phases sameness: every phase carrying the tier-less record of one selection reads as shared,
  // which is what `allSame` checks with `sameRecord` at each row.
  const rows = [tierless, { ...tierless }, reconciled];
  assert.equal(rows.every(row => sameRecord(row, rows[0])), true);
});

test("a saved non-default tier receding to the default still warns", () => {
  const saved: SavedPreference = { ...base, serviceTier: "fast" };
  assert.equal(sameRecord(saved, reconciled), false);
  // Opposite drift (missing vs a named non-default tier) stays a real difference too.
  assert.equal(sameRecord(tierless, saved), false);
});

test("provider, model and reasoning differences still differ", () => {
  assert.equal(sameRecord(tierless, { ...reconciled, provider: "other" }), false);
  assert.equal(sameRecord(tierless, { ...reconciled, model: "other" }), false);
  assert.equal(sameRecord(tierless, { ...reconciled, reasoningLevel: "low" }), false);
});
