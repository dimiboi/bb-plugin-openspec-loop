// The fixture worker asks Loop for the selected skill at use. Loop checks the installed bytes against its pin
// and returns them; a refusal becomes the worker's blocked result before any edit.
export function readInstalledSkill(stage, selected, phase) {
  try {
    const { skill } = phase("opened", {});
    return { bytes: Buffer.from(skill.content) };
  } catch (error) {
    const evidence =
      stage + " could not open " + selected.name + " at " + selected.path + ". " + error.message;
    return { blocked: phase("result", { result: { kind: "blocked", findings: [], checks: [], evidence } }) };
  }
}
