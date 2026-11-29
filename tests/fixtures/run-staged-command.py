"""Run one verbatim worker grant under the caller's inherited permissions."""
import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

command = sys.stdin.buffer.read().decode("utf-8")
cmd = os.environ.get("ComSpec", r"C:\Windows\System32\cmd.exe")
windows_line = f'"{cmd}" /d /s /c "{command}"'
units = len(windows_line.encode("utf-16-le")) // 2 + 1
if units >= 8191:
    sys.exit("Staged invocation exceeds the command processor budget")

if os.name == "nt":
    invocation = windows_line
    display = windows_line
else:
    invocation = ["/bin/sh", "-c", command]
    display = " ".join(shlex.quote(arg) for arg in invocation)

if len(sys.argv) == 2:
    # Rust shlex 1.3 leaves bare cmd.exe unquoted. For a system path and the staged
    # launcher's printable ASCII alphabet its escapes match JSON string escapes.
    assert command.isascii() and command.isprintable() and "'" in command
    assert all(char not in command for char in "$`!^")
    provider_cmd = os.environ["FIXTURE_CODEX_CMD"]
    executable = provider_cmd if provider_cmd == "cmd.exe" else json.dumps(provider_cmd)
    codex_display = f"{executable} /c {json.dumps(command)}"
    trace = {"command": display, "codexCommand": codex_display, "windowsUnits": units}
    Path(sys.argv[1]).write_text(json.dumps(trace), encoding="utf-8")
sys.exit(subprocess.run(invocation).returncode)
