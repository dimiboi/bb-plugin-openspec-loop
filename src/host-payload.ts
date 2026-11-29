import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Workspace } from "./host-contract.ts";
import { inside } from "./host-workspace.ts";

function paths(dataDir: string, workspace: Workspace, id: string) {
  // The RPC accepts only a UUID. Both operations derive paths on the pinned host.
  const directory = join(realpathSync(dataDir), "bb-openspec-payload-" + id);
  if ([workspace.checkout, workspace.planningRoot].some(root => inside(root, directory))) {
    throw new Error("Closeout payload storage must be outside the checkout and planning root.");
  }
  return { directory, file: join(directory, id + ".cjs") };
}

// Create the directory with its private ACL in one operation. Filesystems
// without persistent ACLs cannot enforce the requested Windows mode.
function makePrivateDirectory(directory: string) {
  if (process.platform !== "win32") {
    mkdirSync(directory, { mode: 0o700 });
    return;
  }
  const script = `import ctypes, os, sys
if sys.platform != 'win32' or sys.version_info < (3, 13):
    sys.exit('Windows closeout staging requires native Python 3.13 or newer.')
directory = sys.argv[1]
volume = ctypes.create_unicode_buffer(32768)
flags = ctypes.c_ulong()
kernel = ctypes.windll.kernel32
if not kernel.GetVolumePathNameW(os.path.dirname(directory), volume, len(volume)):
    raise ctypes.WinError()
if not kernel.GetVolumeInformationW(volume.value, None, 0, None, None, ctypes.byref(flags), None, 0):
    raise ctypes.WinError()
if not flags.value & 0x8:  # FILE_PERSISTENT_ACLS
    sys.exit('Windows closeout staging requires a filesystem with persistent access control lists.')
os.mkdir(directory, 0o700)`;
  // Isolated mode also excludes the workspace from Python's import path.
  try {
    execFileSync("python", ["-I", "-S", "-c", script, directory], { windowsHide: true, stdio: "pipe" });
  } catch (cause) {
    throw new Error("Private Windows staging requires native Python 3.13+ on PATH as python and a directory with persistent ACLs. " +
      (cause instanceof Error ? cause.message : String(cause)), { cause });
  }
}

export function stageWorkerPayload(dataDir: string, workspace: Workspace, id: string, program: string) {
  const { directory, file } = paths(dataDir, workspace, id);
  makePrivateDirectory(directory);
  if (realpathSync(directory) !== directory) throw new Error("The closeout payload directory changed.");
  writeFileSync(file, program, { flag: "wx", mode: 0o600 });
  return file;
}

export function cleanWorkerPayload(dataDir: string, workspace: Workspace, id: string) {
  const { directory, file } = paths(dataDir, workspace, id);
  const info = lstatSync(directory, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory() || realpathSync(directory) !== directory) throw new Error("The closeout payload directory changed.");
  if (lstatSync(file, { throwIfNoEntry: false })) unlinkSync(file);
  // Also retires an interrupted preparation that created only the directory.
  // An unexpected file (including another grant) prevents directory removal.
  rmdirSync(directory);
}
