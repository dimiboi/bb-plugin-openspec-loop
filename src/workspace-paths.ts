import { posix, win32 } from "node:path";

// Preflight returns absolute paths in the workspace host's native spelling.
const windowsAbsolute = /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i;

export function workspaceContains(root: string, path: string) {
  const windows = !root.startsWith("/");
  const paths = windows ? win32 : posix;
  if (windows ? !windowsAbsolute.test(root) || !windowsAbsolute.test(path) : !paths.isAbsolute(path)) return false;
  const child = paths.relative(root, path);
  return !paths.isAbsolute(child) && child !== ".." && !child.startsWith(`..${paths.sep}`);
}

export function storeImplementationPath(root: string, path: string) {
  const paths = root.startsWith("/") ? posix : win32;
  return workspaceContains(root, path) && !workspaceContains(paths.join(root, "openspec"), path);
}
