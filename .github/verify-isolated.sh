#!/usr/bin/env bash
set -euo pipefail

# Give the check its own process list. Init still adopts detached test
# processes, but unrelated runner services cannot enter the scan.
init=$(dpkg-query -L docker-ce | grep '/docker-init$')
sudo -n /usr/bin/unshare --pid --fork --mount-proc --kill-child \
  --setgid "$(id -g)" --setuid "$(id -u)" \
  /usr/bin/env PATH="$PATH" HOME="$HOME" USER="$USER" \
  RUNNER_TEMP="$RUNNER_TEMP" CHECKLIST_PARTS="${CHECKLIST_PARTS:-full}" BB_APP_PACKAGE="$BB_APP_PACKAGE" LOOP_RENDERED_DECISION=1 \
  OPENSPEC_TELEMETRY="$OPENSPEC_TELEMETRY" DO_NOT_TRACK="$DO_NOT_TRACK" \
  "$init" -- bash .github/verify.sh "$1"
