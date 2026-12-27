"""Process shutdown checks for the packaged BB harness and its ACP fixture."""
import json
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
import tempfile
import unittest

from bb_test_instance import NODE, REPO, until


def descendants(root_pid):
    children = {}
    for line in subprocess.check_output(["ps", "-axo", "pid=,ppid=,pgid=,command="], text=True).splitlines():
        pid, ppid, pgid, *command = line.split(None, 3)
        children.setdefault(int(ppid), []).append((int(pid), int(pgid), " ".join(command)))
    found, queue = [], [root_pid]
    while queue:
        for child in children.get(queue.pop(), []):
            found.append(child)
            queue.append(child[0])
    return found


def alive(group):
    try:
        os.killpg(group, 0)
        return True
    except ProcessLookupError:
        return False


class PackagedSignalTests(unittest.TestCase):
    def test_acp_hold_releases_on_command_and_exits_when_peer_closes_input(self):
        with tempfile.TemporaryDirectory() as temp:
            flag = Path(temp) / "hold-worker"
            with subprocess.Popen([NODE, str(REPO / "tests/fixtures/agent.mjs")],
                                  env={**os.environ, "LOOP_FIXTURE_ROOT": temp},
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as agent:
                def send(request_id, method, params):
                    agent.stdin.write(json.dumps(dict(jsonrpc="2.0", id=request_id, method=method, params=params)) + "\n")
                    agent.stdin.flush()

                def receive():
                    self.assertTrue(select.select([agent.stdout], [], [], 5)[0], "No ACP reply")
                    return json.loads(agent.stdout.readline())

                def hold(request_id):
                    flag.touch()
                    send(request_id, "session/prompt", {"prompt": [{"text": "LOOP_FIXTURE_HOLD"}]})
                    send(request_id + 1, "initialize", {})
                    # The next request was handled while the held prompt stayed open.
                    self.assertEqual(receive()["id"], request_id + 1)

                try:
                    hold(1)
                    flag.unlink()
                    self.assertEqual(receive(), {"jsonrpc": "2.0", "id": 1, "result": {"stopReason": "end_turn"}})
                    hold(3)
                    agent.stdin.close()
                    self.assertEqual(agent.wait(3), 0)
                    self.assertTrue(flag.exists())
                    self.assertEqual(agent.stdout.read(), "")
                finally:
                    if agent.poll() is None:
                        agent.kill()

    def test_sigterm_stops_services_and_removes_scratch_folder(self):
        with tempfile.TemporaryDirectory() as temp:
            log = Path(temp) / "harness.log"
            # A session of its own lets the test signal the whole group, as timeout does.
            with log.open("w") as output:
                harness = subprocess.Popen([sys.executable, str(REPO / "tests/stock-integration.py"), "--case", "fresh"],
                                           env={**os.environ, "TMPDIR": temp}, stdout=output, stderr=output,
                                           start_new_session=True)
            groups = set()
            try:
                def services():
                    tree = descendants(harness.pid)
                    names = ("server/dist/index.js", "bb-host-daemon.js")
                    return tree if all(any(name in command for *_, command in tree) for name in names) else None
                try:
                    tree = until(services, 90)
                except RuntimeError:
                    self.fail("Disposable BB services never started:\n" + log.read_text(errors="replace")[-2000:])
                groups = {group for _, group, _ in tree if group != harness.pid}
                self.assertTrue(groups)
                os.killpg(harness.pid, signal.SIGTERM)
                harness.wait(60)
                self.assertEqual([command for _, group, command in tree if group in groups and alive(group)], [])
                self.assertEqual([path.name for path in Path(temp).glob("loop-stock-*")], [])
                self.assertEqual(harness.returncode, 128 + signal.SIGTERM, log.read_text(errors="replace")[-2000:])
            finally:
                for group in groups | {harness.pid}:
                    try:
                        os.killpg(group, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                harness.wait()


if __name__ == "__main__":
    unittest.main()
