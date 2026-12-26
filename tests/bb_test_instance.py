"""Disposable BB lifecycle shared by stock regressions and contributor trials."""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import time
from urllib.request import urlopen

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


class DisposableBB:
    def __init__(self, root, source=REPO, extra_env=None, separate_host_data_dir=False):
        # With a separate host data dir the server never records the daemon's host id, so BB
        # has no primary host, as when server and host daemon run in separate containers.
        self.separate_host_data_dir = separate_host_data_dir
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
            self.processes.append(self.stack.enter_context(service("../server/dist/index.js", [],
                self.server_env, self.root / "server.log", self.server_runtime)))
            until(self.listening)
            self.daemon_services = self.stack.enter_context(contextlib.ExitStack())
            self.launch_daemon()
            self.machine = until(self.connected_machine)
            project = self.bb("project", "create", "--name", "Loop integration", "--root", str(self.checkout),
                              "--machine", self.machine["id"])
            self.project_id = project.get("project", project)["id"]
            self.base = {"BB_PROJECT_ID": self.project_id}
            for task in ("thread-title", "commit-message", "voice"):
                self.bb("settings", "ai-services", "set", task, "off")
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

    def history(self, run_id, context=None, timeout=55):
        output = subprocess.check_output([NODE, str(CLI), "workflows", "history", run_id, "--limit", "100"],
            cwd=self.checkout, env={**self.env, **self.base, **(context or {})}, text=True, timeout=timeout,
            stderr=subprocess.PIPE)
        rows = [json.loads(line) for line in output.splitlines()]
        # Two-call probe and greeting control must never silently truncate history.
        page = next((r for r in rows if r.get("type") == "page"), {})
        if page.get("nextCursor") is not None:
            raise RuntimeError("Unexpected truncated workflow history")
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
