"""Disposable BB lifecycle shared by packaged regressions and contributor trials."""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import sqlite3
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

REPO = Path(__file__).resolve().parents[1]
CLI = Path(os.environ.get("BB_CLI") or shutil.which("bb")).resolve()
APP = Path(os.environ.get("BB_APP_PACKAGE", CLI.parents[2]))
NODE = str(Path(shutil.which("node")).resolve())


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class WaitTimeout(RuntimeError):
    pass


def until(fn, timeout=45):
    deadline = time.monotonic() + timeout
    while True:
        try:
            value = fn()
            if value:
                return value
        except (OSError, ValueError, subprocess.CalledProcessError):
            pass
        if time.monotonic() > deadline:
            raise WaitTimeout("Timed out waiting for " + fn.__name__)
        time.sleep(.3)



def time_left(deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise WaitTimeout("Packaged delivery deadline expired")
    return remaining


def bounded_cli(bb, deadline, *args, **kwargs):
    try:
        receipt = bb(*args, timeout=min(55, time_left(deadline)), **kwargs)
    except subprocess.TimeoutExpired as error:
        raise WaitTimeout("Packaged delivery CLI exceeded its deadline") from error
    time_left(deadline)
    return receipt


def check_attempt_receipt(receipt, expected):
    execution = receipt["execution"]
    for field in ("runId", "handoffId", "ownerThreadId", "attempt", "callId", "phase", "predecessor"):
        assert execution[field] == expected[field], (field, receipt)
    assert execution.get("workerId") == expected.get("workerId"), receipt
    if "completion" in expected:
        assert execution["completion"] == expected["completion"], receipt
    assert (receipt["runId"], receipt["handoff"], receipt["attempt"], receipt["phase"]) == (
        expected["runId"], expected["handoffId"], expected["attempt"], expected["phase"],
    ), receipt


def wait_for_settling(receipt, expected, deadline):
    assert not receipt.get("settlement") and receipt.get("settling") and not receipt["checkoutReleased"], receipt
    settling = receipt["settling"]
    assert settling["run"] == expected["runId"] and settling["since"] == expected["completion"]["at"], receipt
    # BB and the driver run on the same disposable host. Never recheck past the recorded reporting window.
    window_end = (settling["since"] + 600_000) / 1000
    window_remaining = window_end - time.time()
    if window_remaining <= 0:
        raise WaitTimeout("Packaged delivery settlement window expired")
    time.sleep(min(.3, time_left(deadline), window_remaining))
    if time.time() >= window_end:
        raise WaitTimeout("Packaged delivery settlement window expired")
    time_left(deadline)


def archive_closeout(read, expected, deadline, *, first=None):
    """Observe release or held inspection, rechecking only exact settling progress."""
    receipt = first if first is not None else read(deadline)
    while True:
        time_left(deadline)
        check_attempt_receipt(receipt, expected)
        assert not receipt.get("settlement"), receipt
        if not receipt.get("settling"):
            disposition = receipt["disposition"]
            assert (disposition == "confirmed-archive" and receipt["checkoutReleased"]) or (
                disposition == "inspection" and not receipt["checkoutReleased"]
            ), receipt
            return receipt
        expected = receipt["execution"]
        wait_for_settling(receipt, expected, deadline)
        receipt = read(deadline)


def stop_on_signals():
    """Unwind normal teardown on SIGTERM, as from timeout, or SIGINT; later signals cannot cut it short."""
    def stop(number, frame):
        # A no-op handler, unlike SIG_IGN, is not inherited by processes teardown starts.
        for name in (signal.SIGTERM, signal.SIGINT):
            signal.signal(name, lambda *_: None)
        raise SystemExit(128 + number)
    for name in (signal.SIGTERM, signal.SIGINT):
        signal.signal(name, stop)


@contextlib.contextmanager
def service(script, args, env, log, runtime=NODE):
    with log.open("w") as output:
        proc = subprocess.Popen([runtime, str((APP / "dist" / script).resolve()), *args], env=env,
                                stdout=output, stderr=output, start_new_session=True)
        try:
            yield proc
        finally:
            try:
                os.killpg(proc.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                proc.wait(8)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()


def rpc(bb, root, method, value=None, context=None):
    if value is None:
        return bb("plugin", "rpc", "call", "openspec-loop", method, context=context)
    path = root / "rpc-input.json"
    path.write_text(json.dumps(value))
    return bb("plugin", "rpc", "call", "openspec-loop", method, "--input-file", str(path), context=context)


def fixture_events(root):
    path = root / "events.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def fixture_event_prefix(payload):
    """Keep complete JSONL events up to the first interrupted or invalid record."""
    rows = []
    for line in payload.splitlines(keepends=True):
        if not line.endswith(b"\n"):
            return rows, False
        try:
            row = json.loads(line)
        except ValueError:
            return rows, False
        if not isinstance(row, dict):
            return rows, False
        rows.append(row)
    return rows, True


def inventory(directory):
    return sorted((dict(path=str(path.relative_to(directory)), mode=path.stat().st_mode,
                        content=hashlib.sha256(path.read_bytes()).hexdigest())
                   for path in directory.rglob("*") if path.is_file()), key=lambda entry: entry["path"])


def copy_package(root, source=REPO):
    source = Path(source).resolve()
    package = root / "plugin"
    shutil.copytree(source, package, symlinks=True,
                    ignore=lambda directory, _: {".git", "dist", "__pycache__"} if Path(directory) == source else {"__pycache__"})
    return package


def disposable_processes(root):
    """Report surviving scratch processes, including workers that detached from the services."""
    ps = subprocess.run(["ps", "-eo", "pid=,stat=,args="], capture_output=True, text=True, check=True, timeout=10)
    found = []
    for line in ps.stdout.splitlines():
        pid, state, args = line.strip().split(maxsplit=2)
        if state.startswith("Z"):
            continue
        try:
            cwd = os.readlink(f"/proc/{pid}/cwd")
        except OSError:
            cwd = ""
        if str(root) in args or cwd == str(root) or cwd.startswith(str(root) + "/"):
            found.append(int(pid))
    return found


def disposable_workers_stopped(root):
    """Wait for workers to exit after the service leaders have stopped."""
    def workers_exited():
        return not disposable_processes(root)

    try:
        until(workers_exited, timeout=8)
    except WaitTimeout:
        return False
    return True


def packaged_observer(root):
    observer = (REPO / "tests/fixtures/packaged-bb-observer.mjs").as_uri()
    return {"LOOP_PACKAGED_OBSERVER": str(root), "NODE_OPTIONS": "--import=" + observer}


def packaged_boundaries(root):
    path = root / "boundary.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def qualify_stock_guard(instance):
    bb = instance.bb
    plugins = bb("plugin", "list")["plugins"]
    if any(p["id"] == "workflows" and p["enabled"] for p in plugins):
        bb("plugin", "disable", "workflows")
    assert not any(p["id"] == "workflows" and p["enabled"] for p in bb("plugin", "list")["plugins"])
    for route, payload in (("cli", {"argv": ["list", "--json"]}), ("rpc/getRun", {})):
        url = instance.url + "/api/v1/plugins/workflows/" + route

        def probe(mode):
            return urlopen(Request(url, data=json.dumps(payload).encode(),
                                   headers={"x-loop-fixture-guard-probe": mode, "Content-Type": "application/json"}),
                           timeout=12)

        try:
            with probe("1"):
                pass
        except HTTPError as error:
            assert error.code == 410
        else:
            raise AssertionError("Attempted stock access was not blocked by the guard")
        try:
            with probe("qualify") as response:
                rejected = json.load(response)
                assert route == "cli" and rejected["exitCode"] != 0
                code = json.loads(rejected["stdout"])["error"]["code"]
        except HTTPError as error:
            assert error.code in (404, 503)
            code = json.load(error)["error"]["code"]
        assert code in ("plugin_not_found", "plugin_not_running"), code
    assert [row["action"] for row in packaged_boundaries(instance.root)] == [
        "stock-guard-probe", "stock-unavailable-probe",
    ] * 2


class DisposableBB:
    def __init__(self, root, source=REPO, extra_env=None, separate_host_data_dir=False, enable_workflows=True):
        # With a separate host data dir the server never records the daemon's host id, so BB
        # has no primary host, as when server and host daemon run in separate containers.
        self.separate_host_data_dir = separate_host_data_dir
        self.enable_workflows = enable_workflows
        self.root, self.source = Path(root).resolve(), Path(source).resolve()
        self.codex_executable = shutil.which("codex")
        self.server, self.daemon = port(), port()
        self.url = f"http://127.0.0.1:{self.server}"
        # Do not inherit operator routing, provider homes, or credentials. Live callers
        # may explicitly select the native Codex home via extra_env.
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith(("BB_", "CODEX_", "OPENAI_", "ANTHROPIC_"))
                    and not k.endswith("_API_KEY")
                    and k not in ("HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME")}
        home = self.root / "home"
        home.mkdir(parents=True)
        self.env.update(HOME=str(home), BB_DATA_DIR=str(self.root / "instance"), BB_SERVER_URL=self.url,
                        BB_SERVER_PORT=str(self.server), BB_HOST_DAEMON_PORT=str(self.daemon),
                        BB_CLI=str(CLI), OPENSPEC_TELEMETRY="0", DO_NOT_TRACK="1")
        self.env.update(extra_env or {})
        self.server_runtime = NODE
        self.server_env = {**self.env, "BB_SERVER_BIND_HOST": "127.0.0.1", "NODE_ENV": "production",
                           "BB_APP_VERSION": json.loads((APP / "package.json").read_text())["version"]}
        # Copy only the installed build toolchain; never provider settings or auth.
        cache = Path(os.environ.get("BB_DATA_DIR", Path.home() / ".bb")) / "plugins"
        for toolchain in cache.glob("toolchain-*"):
            if toolchain.is_dir() and ".staging" not in toolchain.name:
                shutil.copytree(toolchain, self.root / "instance/plugins" / toolchain.name, symlinks=True)
        self.checkout = self.root / "project"
        self.checkout.mkdir()
        subprocess.run(["git", "init", "-q", str(self.checkout)], check=True, capture_output=True)
        self.base, self.package = {}, None
        self.cleanup = {"portsClosed": None, "servicesStopped": None}
        self.processes = []

    def bb(self, *args, context=None, timeout=55):
        result = subprocess.run([NODE, str(CLI), *args, "--json"], cwd=self.checkout,
                                env={**self.env, **self.base, **(context or {})},
                                capture_output=True, text=True, timeout=timeout)
        if result.returncode:
            # Stock regressions inspect precise refusal diagnostics. Trial reports
            # serialize only safe assertion names and never this exception text.
            error = RuntimeError("bb " + " ".join(args[:2]) + ": " + (result.stderr or result.stdout)[-1400:])
            error.operation = "bb " + " ".join(args[:2])
            raise error
        return json.loads(result.stdout)

    def listening(self):
        with socket.create_connection(("127.0.0.1", self.server), .25):
            return True

    def services_closed(self):
        for number in [self.server, self.daemon]:
            with socket.socket() as sock:
                sock.settimeout(.25)
                if sock.connect_ex(("127.0.0.1", number)) == 0:
                    return False
        return True

    def launch_server(self, log="server.log"):
        proc = self.server_services.enter_context(service("../server/dist/index.js", [],
            self.server_env, self.root / log, self.server_runtime))
        self.processes.append(proc)
        self.server_process = proc
        until(self.listening)

    def stop_server(self, forced=False):
        """Stop only the server, by orderly shutdown or forced termination. The host daemon keeps running."""
        if forced:
            os.killpg(self.server_process.pid, signal.SIGKILL)
            self.server_process.wait(8)
        self.server_services.close()
        until(lambda: not self.port_open(self.server), timeout=15)

    def start_server(self):
        self.launch_server("server-restarted.log")
        assert until(self.connected_machine)["id"] == self.machine["id"]

    @staticmethod
    def port_open(number):
        with socket.socket() as sock:
            sock.settimeout(.25)
            return sock.connect_ex(("127.0.0.1", number)) == 0

    def restart(self):
        """Restart both services over their existing disposable data."""
        self.daemon_services.close()
        self.server_services.close()
        until(self.services_closed, timeout=8)
        self.launch_server("server-restarted.log")
        self.launch_daemon("daemon-restarted.log")
        assert until(self.connected_machine)["id"] == self.machine["id"]

    def launch_daemon(self, log="daemon.log"):
        env = self.env
        if self.separate_host_data_dir:
            env = {**self.env, "BB_DATA_DIR": str(self.root / "host-instance")}
        proc = self.daemon_services.enter_context(service("bb-host-daemon.js",
                ["join", "--server-url", self.url, "--host-daemon-port", str(self.daemon)],
                env, self.root / log))
        self.processes.append(proc)

    def connected_machine(self):
        return next((m for m in self.bb("machine", "list") if m["status"] == "connected"), None)

    def add_cleanup(self, callback, *args, **kwargs):
        self.stack.callback(callback, *args, **kwargs)

    def __enter__(self):
        self.stack = contextlib.ExitStack()
        try:
            self.server_services = self.stack.enter_context(contextlib.ExitStack())
            self.launch_server()
            self.daemon_services = self.stack.enter_context(contextlib.ExitStack())
            self.launch_daemon()
            self.machine = until(self.connected_machine)
            project = self.bb("project", "create", "--name", "Loop integration", "--root", str(self.checkout),
                              "--machine", self.machine["id"])
            self.project_id = project.get("project", project)["id"]
            self.base = {"BB_PROJECT_ID": self.project_id}
            for task in ("thread-title", "commit-message", "voice"):
                self.bb("settings", "ai-services", "set", task, "off")
            if self.enable_workflows:
                self.bb("plugin", "enable", "workflows")
            return self
        except BaseException:
            self.__exit__(*__import__("sys").exc_info())
            raise

    def __exit__(self, kind, value, traceback):
        errors = []
        ports_closed = None

        def finished_probing_ports():
            nonlocal ports_closed
            ports_closed = None
            try:
                ports_closed = self.services_closed()
            except OSError as error:
                errors.append(type(error).__name__)
            return ports_closed is not False

        try:
            self.stack.close()
        except Exception as error:
            errors.append(type(error).__name__)
        try:
            until(finished_probing_ports, 8)
        except Exception as error:
            errors.append(type(error).__name__)
        self.cleanup.update(portsClosed=ports_closed,
                            servicesStopped=all(p.poll() is not None for p in self.processes))
        if errors:
            self.cleanup["errors"] = errors
            if kind is None:
                raise RuntimeError("Disposable BB teardown failed")
        return False

    def install(self):
        self.package = copy_package(self.root, self.source)
        self.bb("plugin", "install", str(self.package), "--yes")
        return self.package

    def loop_records(self, owner):
        """Read the selected package's journal without asking Loop to reconcile."""
        path = self.root / "instance/plugins/openspec-loop/data.db"
        if not path.is_file():
            raise RuntimeError("Loop journal is unavailable")
        with contextlib.closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
            records = [json.loads(body) for (body,) in db.execute("SELECT body FROM workflow_handoffs")]
        return [r for r in records if r["owner"] == owner]

    def loop_attempts(self, owner, handoff=None):
        rows = []
        for record in self.loop_records(owner):
            if handoff is not None and record["id"] != handoff:
                continue
            for entry in record["executions"]:
                completion = entry.get("completion", {})
                worker = entry.get("attachment", {}).get("workerId")
                rows.append({**entry, "runId": entry["id"], "callId": entry["call"],
                    "handoffId": record["id"], "ownerThreadId": record["owner"], "workerId": worker,
                    "state": completion.get("kind") or ("running" if worker else
                        "held" if entry.get("launchHeld") else "dispatching" if entry.get("dispatchedAt") else "reserved")})
        return rows

    def thread_events(self, thread_id, deadline=None):
        rows, after = [], 0
        while True:
            timeout = 10 if deadline is None else min(10, deadline - time.monotonic())
            if timeout <= 0:
                raise TimeoutError("Thread history deadline expired")
            with urlopen(f"{self.url}/api/v1/threads/{thread_id}/events?afterSeq={after}&order=asc&limit=100", timeout=timeout) as response:
                result = json.load(response)
            batch = result if isinstance(result, list) else result.get("events", [])
            rows.extend(batch)
            if not batch:
                return rows
            newest = max(row["seq"] for row in batch)
            if newest <= after:
                raise RuntimeError("Thread event pagination did not advance")
            after = newest


class TrialBB(DisposableBB):
    """Contributor trial instance with the packaged matrix's dependency guard."""
    def __init__(self, root, source=REPO, extra_env=None):
        super().__init__(root, source, {**(extra_env or {}), **packaged_observer(root)},
                         enable_workflows=False)
