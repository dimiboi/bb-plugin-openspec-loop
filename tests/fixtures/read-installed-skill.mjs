// The fixture worker uses its own catalog and reads the same installed file a
// provider would open. Return the bytes only after Loop accepts their identity.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export function readInstalledSkill(stage, selected, catalog, phase) {
  try {
    const source = catalog.find((item) => item.id === selected.skillId && item.name === selected.name);
    if (!source) throw new Error("missing from the worker catalog");
    if (source.filePath !== selected.path) throw new Error("installed path differs from the selected path");
    const bytes = readFileSync(source.filePath);
    const digest = createHash("sha256").update(bytes).digest("hex");
    phase("opened", { source: source.filePath, digest });
    return { bytes };
  } catch (error) {
    const evidence =
      stage + " could not open " + selected.name + " at " + selected.path + ". " + error.message;
    return { blocked: phase("result", { result: { kind: "blocked", findings: [], checks: [], evidence } }) };
  }
}
