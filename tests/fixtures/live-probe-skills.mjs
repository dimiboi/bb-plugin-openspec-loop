import assert from "node:assert/strict";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { nativeSkillContent } from "../../src/host-workspace.ts";
import { phaseSkills } from "../../src/phase-skills.ts";

const checkout = realpathSync(process.argv[2]);
const generated = process.argv[3];
assert.deepEqual(readdirSync(join(checkout, ".agents/skills")).sort(), Object.values(phaseSkills).sort());
for (const [phase, name] of Object.entries(phaseSkills)) {
  const skill = await nativeSkillContent(checkout, "codex", name);
  assert.ok(skill, `${phase} needs ${name}`);
  assert.equal(skill.path, join(checkout, ".agents", "skills", name, "SKILL.md"));
  assert.ok(skill.content.includes(`name: ${name}`));
  assert.equal(skill.content, readFileSync(join(generated, name, "SKILL.md"), "utf8"));
}
