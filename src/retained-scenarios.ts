import { parser } from "@lezer/markdown";

// Read headings only. Native OpenSpec owns the actual merge and interpretation
// of removal, retirement, and rename operations on the isolated copy.
function scenarios(markdown: string, delta: boolean) {
  const result = new Map<string, string[]>();
  let modified = !delta;
  let current: string[] | undefined;
  parser.parse(markdown).iterate({
    enter(node) {
      if (!/^ATXHeading[234]$/.test(node.name)) return;
      const heading = markdown
        .slice(node.from, node.to)
        .replace(/^#+\s+|\s+#+\s*$/g, "")
        .trim();
      if (node.name === "ATXHeading2") {
        modified = !delta || heading === "MODIFIED Requirements";
        current = undefined;
      } else if (node.name === "ATXHeading3") {
        current = undefined;
        if (modified && heading.startsWith("Requirement:")) {
          current = [];
          result.set(heading.slice(12).trim(), current);
        }
      } else if (heading.startsWith("Scenario:")) current?.push(heading.slice(9).trim());
    },
  });
  return result;
}

export function missingScenarios(location: string, canonical: string, delta: string) {
  const original = scenarios(canonical, false);
  const findings = [];
  for (const [name, retained] of scenarios(delta, true)) {
    const available = [...retained];
    for (const scenario of original.get(name) ?? []) {
      const index = available.indexOf(scenario);
      if (index >= 0) available.splice(index, 1);
      else
        findings.push({
          location,
          evidence: name + " omits the canonical scenario " + scenario,
          expected: "Include the complete retained scenario in the MODIFIED requirement.",
        });
    }
  }
  return findings;
}
