#!/usr/bin/env bash
# BB runs this in each new worktree it creates (`bb guide environments`).
# It installs dependencies with the Node version pinned in .node-version and
# runs the SQLite smoke check from CONTRIBUTING.md. A failure discards the worktree.
set -eu

want="v$(tr -d '[:space:]v' < .node-version)"
# The host daemon may not inherit the login shell's PATH.
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/share/fnm:$HOME/.cargo/bin"

if command -v fnm >/dev/null 2>&1; then
  fnm install "$want"
  node_dir="$(dirname "$(fnm exec --using="$want" -- node -p process.execPath)")"
  PATH="$node_dir:$PATH"
fi
if [ "$(node --version 2>/dev/null)" != "$want" ]; then
  echo ".bb-env-setup.sh: Node $want (.node-version) is not available. Install fnm or Node $want." >&2
  exit 1
fi

npm ci --no-audit --no-fund
node -e 'new (require("better-sqlite3"))(":memory:").prepare("SELECT 1").get()'
echo ".bb-env-setup.sh: dependencies installed with Node $want"
