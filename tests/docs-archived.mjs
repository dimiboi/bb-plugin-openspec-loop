// Runs the documentation test on a scratch copy where every active change is archived, because archive changes the
// canonical specs that the test reads. The checkout is never written to, and the copy is removed on every exit path.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = realpathSync(new URL("..", import.meta.url).pathname);
const copy = realpathSync(mkdtempSync(join(tmpdir(), "docs-archived-")));
let child;
const cleanup = () => rmSync(copy, { recursive: true, force: true });
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    child?.kill("SIGKILL");
    cleanup();
    process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 })[signal]);
  });
}
process.on("exit", cleanup);

try {
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBuffer: 1 << 28 })
    .toString().split("\0").filter(Boolean);
  for (const file of new Set(listed)) {
    // A tracked file the checkout deleted is simply absent from the copy.
    if (!existsSync(join(root, file))) continue;
    mkdirSync(dirname(join(copy, file)), { recursive: true });
    copyFileSync(join(root, file), join(copy, file));
  }
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
  const changes = join(copy, "openspec", "changes");
  for (const name of existsSync(changes) ? readdirSync(changes).sort() : []) {
    if (name === "archive" || name.startsWith(".")) continue;
    execFileSync("openspec", ["archive", name, "--yes"], { cwd: copy, stdio: "inherit" });
  }
  const code = await new Promise((resolve, reject) => {
    child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--experimental-strip-types", "--test", "tests/docs.test.ts"],
      { cwd: copy, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (status, signal) => resolve(signal ? 1 : status));
  });
  process.exitCode = code;
} finally {
  cleanup();
}
