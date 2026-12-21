#!/bin/sh
# Runs a command with the Node pinned in .node-version first on PATH, so a check never runs on whatever node the caller resolves.
want=$(cat "$(dirname "$0")/../.node-version")
if [ "$(node -v 2>/dev/null)" != "v$want" ]; then
  for dir in "${FNM_DIR:-$HOME/.local/share/fnm}/node-versions/v$want/installation/bin" \
    "$HOME/.nvm/versions/node/v$want/bin" "$HOME/.asdf/installs/nodejs/$want/bin" "$HOME/.local/share/mise/installs/node/$want/bin"; do
    if [ -x "$dir/node" ]; then PATH="$dir:$PATH"; break; fi
  done
fi
if [ "$(node -v 2>/dev/null)" != "v$want" ]; then
  echo "Node v$want from .node-version is not available (found $(node -v 2>/dev/null || echo none))." >&2
  exit 1
fi
exec "$@"
