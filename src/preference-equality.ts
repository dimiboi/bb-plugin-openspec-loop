import type { SavedPreference } from "./phase-preferences.ts";

// BB reconciles a tier-less value to the provider default tier on picker load, so a missing tier
// compares as that tier. A named non-default tier stays distinct.
export const DEFAULT_TIER = "default";

export const sameChoice = (a: SavedPreference, b: SavedPreference) =>
  a.provider === b.provider && a.model === b.model && a.reasoningLevel === b.reasoningLevel;
export const sameRecord = (a: SavedPreference, b: SavedPreference) =>
  sameChoice(a, b) && (a.serviceTier ?? DEFAULT_TIER) === (b.serviceTier ?? DEFAULT_TIER);
