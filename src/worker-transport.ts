import { createHash } from "node:crypto";
import type { Workspace } from "./host-contract.ts";

export function usesStagedPayload(workspace: Workspace) {
  return workspace.workerTransport === "staged" || workspace.workerShell === "powershell" ||
    /^(?:[A-Za-z]:[\\/]|\\\\)/.test(workspace.planningRoot);
}

export function posixWorkerCommand(program: string) {
  return "node <<'OPEN_SPEC_LOOP_SYNC'\n" + program + "OPEN_SPEC_LOOP_SYNC";
}

// Keep the fixed bootstrap readable. Only the filesystem path is encoded so
// user-supplied names never become shell syntax. All variable inputs are argv.
const bootstrap = [
  "const [reference, digest, grant] = process.argv.slice(1);",
  "let bytes;",
  "try {",
  "bytes = require('node:fs').readFileSync(Buffer.from(reference, 'base64url').toString('utf8'));",
  "const actual = require('node:crypto').createHash('sha256').update(bytes).digest('hex');",
  "require('node:assert/strict').equal(actual, digest, 'Closeout payload digest mismatch.');",
  "} catch (error) {",
  "if (grant) console.log(JSON.stringify({archiveLauncher: grant, status: 'pre_spawn_refused', message: error.message}));",
  "else console.error(error.message);",
  "process.exit(1);",
  "}",
  "new Function('require', bytes.toString('utf8'))(require);",
].join(" ");

export function stagedWorkerCommand(path: string, program: string, archiveGrant?: string) {
  const reference = Buffer.from(path).toString("base64url");
  const digest = createHash("sha256").update(program).digest("hex");
  if (archiveGrant !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(archiveGrant)) {
    throw new Error("Invalid Archive grant ID.");
  }
  const command = `node -e "${bootstrap}" -- ${reference} ${digest}${archiveGrant ? " " + archiveGrant : ""}`;
  // Leave room for the shell path and switches even under cmd.exe's 8191-character limit.
  if (command.length > 4096) throw new Error("The workspace host staging reference is too long.");
  return command;
}
