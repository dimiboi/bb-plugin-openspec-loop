"""Run the hosted delivery cases through the installed Loop package on disposable BB."""
import argparse
import contextlib
from concurrent.futures import ThreadPoolExecutor
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import shlex
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

from bb_test_instance import (rpc, APP, CLI, NODE, REPO, DisposableBB, WaitTimeout, archive_closeout, bounded_cli, check_attempt_receipt,
                              disposable_workers_stopped, fixture_event_prefix, fixture_events as events, inventory,
                              packaged_boundaries as boundary, packaged_observer, qualify_stock_guard, stop_on_signals,
                              time_left, until, wait_for_settling)
from bb_trial import configure_greeting_fixture, seed
from bb_live_probe import accepted_notice, completion_notices
from bb_scripted_delivery import ScriptedDelivery, assistant_messages, directive, fixture_notice, verify_delivery

WORKER_PROVIDER = "acp-loop-fixture"
WORKER_MODEL = "fixture"
WORKER_REASONING = "medium"
MIXED_PROVIDER = "acp-loop-mixed"
UNKNOWN_PROVIDER = "acp-loop-unknown"
CASES = (
    "fresh", "phase-models", "phase-models-no-primary", "content", "mode", "close-apply",
    "close-archive", "ownership", "retention", "stale-release", "verify-only", "verify-fallback",
    "archive-dispatch", "apply-drift", "node-free-path", "decision-race", "decision-uncertain",
)
EXPECTED = {
    "archive-dispatch": "failed-archive-dispatch",
    "apply-drift": "confirmed-archive-release",
    "close-archive": "owner-closed",
    "decision-race": "qualified-revision",
    "decision-uncertain": "held-without-resend",
}
TRACE_LIMIT = 1024 * 1024
PHASES = {"Review", "Revise", "Apply", "Verify", "Archive"}
STATES = {"reserved", "dispatching", "running", "held", "cancelling", "completed",
          "failed", "interrupted", "cancelled", "archived", "deleted", "rejected"}
OPERATIONS = {
    "setup", "start", "status", "advance", "resume", "answer", "stop", "close", "phase",
    "worker-completion", "parent-notice", "initial-apply", "archive-escalation",
    "native-archive", "archive-release", "checkout-reuse", "predecessor-hold",
    "dispatch-expiry", "competing-control", "permission-request", "parent-progress", "parent-follow-up",
}
TRACE_ACTIONS = {"cleared", "live-archive", "waiting", "start-receipt",
                 "parent-report", "assignment-checked", "retired-observe-rejected",
                 "permission-response", "accepted-revision", "revise-answers"}
OPERATIONS.update("wait-" + action for action in TRACE_ACTIONS)


class TraceOversize(RuntimeError):
    pass


def bounded_observation(path):
    try:
        with path.open("rb") as source:
            data = source.read(TRACE_LIMIT + 1)
    except OSError:
        return [], False
    if len(data) > TRACE_LIMIT:
        raise TraceOversize("Fixture trace exceeds its evidence limit")
    return fixture_event_prefix(data)


def linux_coverage(diagnostic):
    """Keep only the machine fields from the two supported denial formats."""
    match = re.search(r"Linux process coverage incomplete: pid=[0-9]+ "
                      r"operation=(cwd|fd-list|fd-link|fd-table) code=([A-Z][A-Z0-9]*|unknown)(?![A-Za-z0-9_-])",
                      diagnostic)
    if match:
        operation, code = match.groups()
        return dict(operation=operation, code=code if code in errno.errorcode.values() else "unknown")
    if ("Cannot scan for detached processes" in diagnostic and
            re.search(r"\bEACCES\b[^\n]*\breadlink ['\"]/proc/[0-9]+/cwd['\"]", diagnostic)):
        return dict(operation="cwd", code="EACCES")
    return "unavailable"


def failure_details(progress, error):
    def field(name, allowed, default="unavailable"):
        value = progress.get(name)
        return value if isinstance(value, str) and value in allowed else default

    operation = field("operation", OPERATIONS, "setup")
    coverage = linux_coverage(str(error)) if operation == "close" and isinstance(error, RuntimeError) else "unavailable"
    if coverage != "unavailable":
        category = "process-scan-denied" if coverage["code"] == "EACCES" else "command"
    elif progress.get("hardSettlement") is True:
        category = "settlement"
    elif isinstance(error, TraceOversize):
        category = "trace-oversize"
    elif isinstance(error, (WaitTimeout, TimeoutError, subprocess.TimeoutExpired)):
        category = "timeout"
    elif isinstance(error, AssertionError):
        category = "assertion"
    else:
        category = "command"
    released = progress.get("checkoutReleased")
    prior_counts = {key: progress[key] for key in ("grants", "workersCreated", "spawnRequests", "nativeInvocations")
                    if type(progress.get(key)) is int and progress[key] >= 0}
    return dict(operation=operation, category=category, phase=field("phase", PHASES), state=field("state", STATES),
                lastObservedCounts=prior_counts or "unavailable",
                checkoutReleased=released if isinstance(released, bool) else "unavailable",
                priorProgress=field("priorProgress", {"archive-escalation", "apply-escalation"}),
                trace=field("trace", {"complete"}), history=field("history", {"complete"}), processCoverage=coverage)


@contextlib.contextmanager
def capture_failure(progress):
    try:
        yield
    except Exception as error:
        if "_failure" not in progress:
            progress["_failure"] = (error, failure_details(progress, error))
        raise


def passive_counts(root):
    counts = dict(boundary="unavailable", trace="unavailable")
    for file, coverage, actions in (
        ("boundary.jsonl", "boundary", {"stockAttempts": "stock-attempt", "spawnRequests": "spawn-request",
                                        "workersCreated": "spawn-created"}),
        ("events.jsonl", "trace", {"nativeInvocations": "native-invocation"}),
    ):
        try:
            rows, complete = bounded_observation(root / file)
        except TraceOversize:
            continue
        if complete:
            counts[coverage] = "complete"
            counts.update({key: sum(row.get("action") == action for row in rows) for key, action in actions.items()})
    return counts


def worker_selection(provider=WORKER_PROVIDER):
    return dict(provider=provider, model=WORKER_MODEL, reasoningLevel=WORKER_REASONING)


def raw_bb(env, checkout, *args):
    return subprocess.run([NODE, CLI, *args, "--json"], cwd=checkout, env=env,
                          capture_output=True, text=True, timeout=55)


def request(instance, path, body):
    with urlopen(Request(instance.url + path, data=json.dumps(body).encode(),
                        headers={"Content-Type": "application/json"}), timeout=12) as result:
        return json.load(result)


def setup(instance):
    root, bb = instance.root, instance.bb
    qualify_stock_guard(instance)
    configure_greeting_fixture(instance)
    (root / "greeting-control").unlink()
    if instance.case in ("phase-models", "phase-models-no-primary", "verify-only"):
        agent = dict(id="loop-fixture", displayName="Loop fixture", command=NODE,
                     args=[str(REPO / "tests/fixtures/agent.mjs")], env={"LOOP_FIXTURE_ROOT": str(root)},
                     nativeReasoning=dict(configId="reasoning", supportedLevels=["medium"], defaultLevel="medium"),
                     nativeSkillRoots={"project": ["fixture-skills"]})
        mixed = {**agent, "id": "loop-mixed", "displayName": "Loop alternate"}
        unknown = {k: v for k, v in agent.items() if k != "nativeReasoning"}
        unknown.update(id="loop-unknown", displayName="Loop unknown")
        bb("plugin", "config", "provider-acp", "set", "customAgents", json.dumps([agent, mixed, unknown]))
    instance.install()


def prepare(instance):
    seed(instance.checkout)
    root_spec = instance.checkout / "openspec"
    change = root_spec / "changes/show-greeting"
    # The matrix uses the same worker and skills as the contributor fixture.
    # This fixture adds untouched canonical files for exact mode and byte checks.
    for capability in ("arrival", "departure"):
        directory = root_spec / "specs" / capability
        directory.mkdir()
        (directory / "spec.md").write_text(
            f"# {capability} Specification\n\n## Purpose\nRecord {capability}.\n\n## Requirements\n\n"
            f"### Requirement: {capability}\nThe application SHALL record {capability}.\n\n"
            "#### Scenario: Registered event\n- **WHEN** registered\n- **THEN** a record exists\n")
    shutil.rmtree(change)
    write_greeting_plan(change, capability="packaged-greeting")


def write_greeting_plan(change, name="Greeting", capability="greeting"):
    (change / "specs" / capability).mkdir(parents=True)
    files = {
        ".openspec.yaml": "schema: spec-driven", "proposal.md": "## Why\nPeople need greetings.\n\n## What Changes\nGreet the user.",
        "design.md": "## Decisions\nUse greeting.txt.", "tasks.md": "- [ ] Create greeting.txt",
        f"specs/{capability}/spec.md": "## ADDED Requirements\n\n### Requirement: " + name +
        "\nThe application SHALL greet users.\n\n#### Scenario: Read greeting\n- **WHEN** read\n- **THEN** it says Hello",
    }
    for path, content in files.items():
        (change / path).write_text(content + "\n")


def parent(instance, provider=WORKER_PROVIDER, prompt="Ready", directory=None, permission="full"):
    bb = instance.bb
    thread = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(directory or instance.checkout),
                "--machine", instance.machine["id"], "--provider", provider, "--model", WORKER_MODEL,
                "--permission-mode", permission, "--prompt", prompt)
    owner = thread.get("thread", thread)["id"]
    ctx = {**instance.base, "BB_THREAD_ID": owner}
    bb("thread", "wait", owner, "--status", "idle", "--timeout", "45s", context=ctx)
    return ctx


class Delivery:
    def __init__(self, instance, progress, context=None):
        self.instance = instance
        self.root, self.bb, self.checkout = instance.root, instance.bb, instance.checkout
        self.specs = self.checkout / "openspec/specs"
        self.change = self.checkout / "openspec/changes/show-greeting"
        self.baseline = inventory(self.specs)
        self.progress = progress
        self.context = context or parent(instance)
        self.owner = self.context["BB_THREAD_ID"]
        self.environment = self.bb("thread", "show", self.owner)["environment"]["id"]
        self.handoff = None

    def cli(self, op, *args, context=None, timeout=55):
        self.progress["operation"] = op
        receipt = self.bb("openspec-loop", op, *args, context=self.context if context is None else context, timeout=timeout)
        if op == "start" and receipt["handoff"] != self.handoff:
            assert receipt["previewDirective"] == directive(receipt["handoff"])
        else:
            assert "previewDirective" not in receipt
        return receipt

    def refuse(self, op, *args, contains, context=None):
        self.progress["operation"] = op
        result = raw_bb({**self.instance.env, **(self.context if context is None else context)}, self.checkout,
                        "openspec-loop", op, *args)
        assert "::openspec-loop-preview" not in result.stdout + result.stderr
        expected = (contains,) if isinstance(contains, str) else contains
        assert result.returncode and any(text in (result.stdout + result.stderr) for text in expected), result
        return result

    def start(self):
        launch = self.cli("start", "show-greeting")
        self.handoff = launch["handoff"]
        self.observe(launch)
        return launch

    def observe(self, receipt):
        self.progress.update(phase=receipt["phase"], checkoutReleased=receipt["checkoutReleased"])
        if "state" in receipt["execution"]:
            self.progress["state"] = receipt["execution"]["state"]

    def history(self, thread, deadline=None):
        self.progress["history"] = "unavailable"
        rows = self.instance.thread_events(thread, deadline)
        self.progress["history"] = "complete"
        return rows

    def saved(self, *, deadline=None):
        path = self.root / "instance/plugins/openspec-loop/data.db"
        timeout = 5 if deadline is None else min(5, time_left(deadline))
        with contextlib.closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=timeout)) as db:
            row = json.loads(db.execute("SELECT body FROM workflow_handoffs WHERE id=?", (self.handoff,)).fetchone()[0])
            holds = db.execute("SELECT handoff, intent FROM workflow_archive_holds WHERE handoff=?", (self.handoff,)).fetchall()
        if deadline is not None:
            time_left(deadline)
        return row, holds

    def spawns(self):
        return [row for row in boundary(self.root) if row["action"] == "spawn-request" and
                row["metadata"]["handoffId"] == self.handoff]

    def native(self):
        return [row for row in events(self.root) if row["action"] == "native-invocation"]

    def trace(self):
        self.progress["trace"] = "unavailable"
        rows, complete = bounded_observation(self.root / "events.jsonl")
        if complete:
            self.progress["trace"] = "complete"
        errors = [row for row in rows if row.get("action") == "error"]
        assert not errors, errors[:1]
        return rows, complete

    def event(self, action, *, deadline=None, **expected):
        self.progress["operation"] = "wait-" + action
        def match():
            rows, complete = self.trace()
            return next((row for row in rows if row.get("action") == action and
                         all(row.get(key) == value for key, value in expected.items())), None) if complete else None
        return until(match, timeout=75 if deadline is None else time_left(deadline))

    def panel(self, receipt):
        execution = receipt["execution"]
        data = {"ownerThreadId": self.owner, "runId": receipt["runId"]}
        view = rpc(self.bb, self.root, "loopRunView", data)["run"]
        delivery = rpc(self.bb, self.root, "loopDeliveryView", {**data, "handoffId": self.handoff})["delivery"]
        selected, = [e for e in delivery["history"] if e["runId"] == receipt["runId"]]
        assert selected == delivery["selected"] == view
        for key in ("runId", "handoffId", "attempt", "callId", "phase", "state", "canStop"):
            assert view[key] == execution[key], (view, receipt)
        assert view["workerId"] == execution.get("workerId"), view
        return view

    def retained(self, receipt, phase, predecessor, *, deadline=None):
        run = receipt["runId"]
        record, _ = self.saved(deadline=deadline)
        saved, = [entry for entry in record["executions"] if entry["id"] == run]
        assert record["id"] == self.handoff and record["owner"] == self.owner
        assert saved["phase"] == phase and saved["predecessor"] == predecessor
        assert [entry["id"] for entry in record["executions"] if entry["predecessor"] == predecessor] == [run]
        check_attempt_receipt(receipt, {**saved, "runId": saved["id"], "callId": saved["call"],
                                        "handoffId": self.handoff, "ownerThreadId": self.owner,
                                        "workerId": saved.get("attachment", {}).get("workerId")})
        assert receipt["execution"].get("completion") == saved.get("completion")
        return saved

    def worker(self, receipt, phase, predecessor, *, terminal=True, deadline=None):
        saved = self.retained(receipt, phase, predecessor, deadline=deadline)
        execution = receipt["execution"]
        worker = execution["workerId"]
        posted, = [row for row in self.spawns() if row["metadata"]["runId"] == receipt["runId"]]
        assert posted["metadata"] == dict(loopWorker=1, handoffId=self.handoff, attemptId=receipt["attempt"],
                                          callId=execution["callId"], runId=receipt["runId"], ownerThreadId=self.owner)
        created, = [row for row in boundary(self.root) if row["action"] == "spawn-created" and
                    row["metadata"] == posted["metadata"]]
        assert created["worker"] == worker and posted["phase"] == created["phase"] == phase
        thread = (self.bb("thread", "show", worker) if deadline is None else
                  bounded_cli(self.bb, deadline, "thread", "show", worker))["thread"]
        assert (thread["lifecycleOwnerThreadId"], thread["originPluginId"], thread["visibility"], thread["environmentId"]) == (
            self.owner, "openspec-loop", "hidden", self.environment), thread
        assert thread["providerId"] == execution["selection"]["provider"]
        raw = self.history(worker, deadline if deadline is not None else time.monotonic() + 10)
        requests = [row["data"] for row in raw if row["type"] == "client/turn/requested"]
        spawn, = requests
        assert spawn["source"] == "spawn" and spawn["originPluginId"] == "openspec-loop"
        assert hashlib.sha256(spawn["input"][0]["text"].encode()).hexdigest() == saved["promptDigest"]
        assert spawn["execution"]["model"] == execution["selection"]["model"]
        assert spawn["execution"]["reasoningLevel"] == execution["selection"]["reasoningLevel"]
        assert spawn["execution"]["permissionMode"] == execution["permissionMode"]
        owner_dispatch = next(row["data"] for row in self.history(self.owner, deadline)
                              if row["type"] == "client/turn/requested")
        assert spawn["execution"]["permissionMode"] == owner_dispatch["execution"]["permissionMode"]
        grants = [grant for grant in self.saved(deadline=deadline)[0]["writerEvidence"]["grants"] if grant["run"] == receipt["runId"]]
        assert len(grants) == int(any(row.get("runId") == receipt["runId"] and row["action"] == "cleared"
                                      for row in events(self.root))), grants
        if grants:
            grant, = grants
            assert grant["call"] == saved["call"] and grant["child"] == worker and grant["phase"] == phase
        if terminal:
            completion = execution["completion"]
            assert completion["requestId"] == spawn["requestId"], completion
            accepted, = [row for row in raw if row["type"] == "turn/input/accepted" and
                         row["data"].get("clientRequestId") == spawn["requestId"]]
            assert accepted["scope"]["turnId"] == completion["turnId"]
            ended, = [row for row in raw if row["type"] == "turn/completed" and
                      row["scope"].get("turnId") == completion["turnId"]]
            assert ended["data"]["status"] == completion["kind"]
        if acceptance := execution.get("acceptance"):
            assert (acceptance["run"], acceptance["attempt"], acceptance["call"], acceptance["child"]) == (
                receipt["runId"], receipt["attempt"], execution["callId"], worker)
            assert acceptance in self.saved(deadline=deadline)[0]["acceptances"]
        return raw

    def finish(self, launch, *, require_acceptance=True, deadline=None):
        if deadline is None:
            deadline = time.monotonic() + 80
        expected = launch["runId"]
        worker = launch["execution"].get("workerId")
        assert worker, launch
        if self.progress.get("operation") not in {"initial-apply", "archive-escalation"}:
            self.progress["operation"] = "worker-completion"
        def complete():
            self.trace()
            candidates = self.history(worker, deadline)
            return any(row["type"] in ("turn/completed", "client/turn/rejected") for row in candidates)
        until(complete, timeout=time_left(deadline))
        # Read status only after independent evidence says that the BB call ended.
        receipt = bounded_cli(self.cli, deadline, "status", expected)
        check_attempt_receipt(receipt, launch["execution"])
        self.observe(receipt)
        self.worker(receipt, launch["phase"], launch["execution"]["predecessor"], deadline=deadline)
        time_left(deadline)
        if require_acceptance:
            assert receipt["execution"]["acceptance"], receipt
        return receipt

    def notice(self, receipt, *, deadline=None):
        self.progress["operation"] = "parent-notice"
        if deadline is None:
            deadline = time.monotonic() + 30
        run = receipt["runId"]
        def exact_input():
            raw = self.history(self.owner, deadline)
            attempts = self.instance.loop_attempts(self.owner, self.handoff)
            match, = [m for m, attempt in zip(completion_notices(raw, self.owner, attempts), attempts)
                      if attempt["runId"] == run]
            if match:
                assert fixture_notice(match["notice"], run)
                return match["accepted"]
        accepted = until(exact_input, timeout=time_left(deadline))
        time_left(deadline)
        return accepted

    def advance(self, completed, phase):
        old = completed["runId"]
        deadline = time.monotonic() + 35
        while True:
            receipt = bounded_cli(self.cli, deadline, "advance", old)
            if receipt["runId"] != old:
                assert receipt["attempt"] != completed["attempt"], receipt
                assert receipt["execution"]["callId"] != completed["execution"]["callId"], receipt
                self.retained(receipt, phase, old, deadline=deadline)
                time_left(deadline)
                self.observe(receipt)
                return receipt
            check_attempt_receipt(receipt, completed["execution"])
            self.observe(receipt)
            self.progress.update(operation="advance", phase=completed["phase"],
                                 hardSettlement=bool(receipt.get("settlement")),
                                 checkoutReleased=receipt["checkoutReleased"])
            if receipt.get("settlement") or not receipt.get("settling"):
                raise AssertionError(receipt)
            wait_for_settling(receipt, completed["execution"], deadline)

    def through(self, start, phases):
        current = start
        for following in phases:
            current = self.advance(self.finish(current), following)
        return current

    def hold(self):
        assert self.saved()[0].get("closed") is not True
        self.refuse("start", "competing-change", contains="owning parent")

    def confirm(self, receipt):
        record, holds = self.saved()
        intent = record["intent"]
        assert receipt["disposition"] == "confirmed-archive" and receipt["checkoutReleased"], receipt
        assert record["closed"] and not holds and record["outcome"] == receipt["outcome"]
        assert receipt["outcome"]["archive"] == intent["destination"] and receipt["outcome"]["checks"] == intent["checks"]
        assert receipt["outcome"]["checks"] and receipt["outcome"]["differences"] == []
        assert not self.change.exists() and Path(intent["destination"]).is_dir()
        assert (self.checkout / "greeting.txt").read_text() == "Hello\n"
        assert intent["baseline"] == self.baseline
        assert inventory(self.specs) == [{k: v for k, v in row.items() if k != "canonical"} for row in intent["expected"]]
        native, = self.native()
        assert native["pid"] == record["nativePid"] and native["distribution"] == "standalone"
        self.progress.update(checkoutReleased=True, nativeInvocations=1)
def resolve_picker_route(root, project_id, projects, primary_host_id, hosts):
    payload = json.dumps(dict(projectId=project_id, projects=projects, primaryHostId=primary_host_id, hosts=hosts))
    output = subprocess.check_output([NODE, "--disable-warning=ExperimentalWarning", "--experimental-strip-types", "-e",
        'import { resolvePickerRoute } from "./src/picker-routing.ts"; const input = JSON.parse(process.argv[1]);'
    'process.stdout.write(JSON.stringify(resolvePickerRoute(input.projectId, input.projects, input.primaryHostId, input.hosts)));', payload],
        cwd=REPO, text=True, stderr=subprocess.PIPE, timeout=20)
    return json.loads(output)


def provider_models(env, checkout, *args):
    result = raw_bb(env, checkout, "provider", "models", WORKER_PROVIDER, *args)
    assert result.returncode == 0, result.stderr or result.stdout
    return json.loads(result.stdout)

def phase_models_checks(root, bb, env, checkout, url, m, project_id, case):
    host_id_file = root / "instance" / "host-id"
    if case == "phase-models-no-primary":
        assert not host_id_file.exists(), "no-primary instance must not record a server host-id"
    else:
        assert host_id_file.exists() and m["id"] in host_id_file.read_text(), host_id_file
    machines = bb("machine", "list")
    projects = bb("project", "list")
    hosts = [dict(id=row["id"], name=row.get("name", row["id"]), status=row["status"], type=row["type"])
             for row in machines]
    project_rows = [dict(id=row["id"], sources=[dict(hostId=s["hostId"], isDefault=s["isDefault"])
                                                for s in row.get("sources", [])]) for row in projects]
    primary_host_id = None if case == "phase-models-no-primary" else m["id"]
    route = resolve_picker_route(root, None, project_rows, primary_host_id, hosts)
    assert route and route["hostId"] == m["id"] and not route["fromProject"], route
    if case == "phase-models-no-primary":
        unrouted = raw_bb(env, checkout, "provider", "models", WORKER_PROVIDER)
        assert unrouted.returncode == 0 and json.loads(unrouted.stdout) == [], unrouted.stdout
        route = resolve_picker_route(root, project_id, project_rows, None, hosts)
        assert route and route["hostId"] == m["id"] and route["fromProject"], route
        for args in (("--machine", m["id"]), ("--machine", m["id"], "--project", project_id)):
            assert any(row.get("model") == WORKER_MODEL or row.get("id") == WORKER_MODEL
                       for row in provider_models(env, checkout, *args)), args
    else:
        assert provider_models(env, checkout) == provider_models(env, checkout, "--machine", m["id"])

def phase_models_browser(root, bb, env, checkout, url, m, project_id):
    if not os.environ.get("LOOP_TEST_SETTINGS_BROWSER"):
        print(json.dumps(dict(case="phase-models-no-primary", browser="skipped")))
        return
    bb("settings", "general", "onboardingCompletedAt", '"2026-01-01T00:00:00.000Z"')
    # Only the fixture providers may offer models, so Choose must save the fixture default.
    for row in json.loads(raw_bb(env, checkout, "provider", "list").stdout):
        if not row["id"].startswith("acp-loop-"):
            raw_bb(env, checkout, "provider", "disable", row["id"])
    print("Available after disable:", [(row["id"], row.get("available")) for row in json.loads(raw_bb(env, checkout, "provider", "list").stdout)])
    print("Host available after disable:", [(row["id"], row.get("available")) for row in json.loads(raw_bb(env, checkout, "provider", "list", "--machine", m["id"]).stdout)])
    ambient = {k: v for k, v in os.environ.items() if k.startswith("BB_")}
    environment = json.loads(subprocess.check_output([NODE, CLI, "environment", "show", ambient["BB_ENVIRONMENT_ID"], "--json"],
                                                     text=True, stderr=subprocess.PIPE, timeout=20))
    host_id = environment["hostId"]
    def ambient_bb(*args):
        result = subprocess.run([NODE, CLI, *args, "--json"], env={**os.environ, **ambient},
                                capture_output=True, text=True, timeout=120)
        assert result.returncode == 0, result.stderr or result.stdout
        return json.loads(result.stdout)
    script = (REPO / "tests" / "fixtures" / "phase-models-settings.mjs").read_text()
    script = script.replace("__LOOP_SETTINGS_URL__", url).replace("__LOOP_HOST_NAME__", m.get("name", m["id"]))
    script_path = root / "phase-models-settings.mjs"
    script_path.write_text(script)
    opened = ambient_bb("browser-automation", "open", "--backend", "local", "--headless", "--machine", host_id)
    session = opened["id"]
    try:
        run = ambient_bb("browser-automation", "run", session, "--script-file", str(script_path),
                         "--script-host", host_id, "--timeout", "90s")
        print("Browser run:", json.dumps(run)[:8000])
        settings = rpc(bb, root, "readSettings", context={"BB_PROJECT_ID": project_id})
        print("Settings after browser:", json.dumps(settings)[:2000])
        assert settings.get("projects", {}).get(project_id, {}).get("Verify") == worker_selection(MIXED_PROVIDER), run
        print(json.dumps(dict(case="phase-models-no-primary", browser="passed",
                              screenshot=(run.get("images") or [{}])[0].get("path"))))
    finally:
        subprocess.run([NODE, CLI, "browser-automation", "close", session, "--json"],
                       env={**os.environ, **ambient}, capture_output=True, text=True, timeout=60)

def archive_done(delivery, launch, *, require_acceptance=False):
    deadline = time.monotonic() + 80
    finished = delivery.finish(launch, require_acceptance=require_acceptance, deadline=deadline)
    delivery.notice(finished, deadline=deadline)
    delivery.trace()
    assert finished["runId"] == launch["runId"], finished
    def read(end):
        receipt = bounded_cli(delivery.cli, end, "advance", launch["runId"])
        if receipt.get("settlement"):
            check_attempt_receipt(receipt, finished["execution"])
            delivery.progress["hardSettlement"] = True
        return receipt
    result = archive_closeout(read, finished["execution"], deadline)
    delivery.observe(result)
    delivery.progress["operation"] = "archive-release"
    until(lambda: delivery.trace()[1], timeout=time_left(deadline))
    time_left(deadline)
    return result


def verify_case(delivery, kind):
    root, checkout = delivery.root, delivery.checkout
    (root / "fail-verify").touch()
    marker = root / "configured-command-ran"
    if kind == "verify-fallback":
        legacy = {"checks": [{"id": "ignored-check", "command": shlex.join(["touch", str(marker)]),
                              "timeoutMs": 1000}]}
        (checkout / "openspec-loop.json").write_text(json.dumps(legacy))
    if kind == "verify-only":
        rpc(delivery.bb, root, "savePreferences",
            dict(projectId=None, phases=["Verify"], selection=worker_selection(MIXED_PROVIDER)))
    launch = delivery.start()
    original_models = launch["phaseModels"]
    if kind == "verify-only":
        rpc(delivery.bb, root, "savePreferences", dict(projectId=None, phases=["Verify"], selection=None))
    verify = delivery.through(launch, ("Apply", "Verify"))
    failed = delivery.finish(verify, require_acceptance=False)
    delivery.notice(failed)
    completion = failed["execution"]["completion"]
    assert completion["kind"] == "failed" and completion["providerCause"] == "Fixture Verify provider refused the prompt", failed
    assert not failed["execution"].get("acceptance") and not failed["checkoutReleased"]
    failed_view = delivery.panel(failed)
    assert failed_view["diagnostic"] and completion["providerCause"] not in json.dumps(failed_view)
    record, holds = delivery.saved()
    saved_apply = record["latest"]
    assert saved_apply["phase"] == "Apply" and saved_apply["result"]["destination"] == "next" and not holds
    assert failed["recovery"]["apply"] == saved_apply
    assert failed["recovery"]["checkpoint"]["fingerprint"] == saved_apply["fingerprint"]
    assert failed["recovery"]["command"] == f"bb openspec-loop resume {delivery.handoff} --verify-only --json"
    assert len(delivery.spawns()) == 3
    if kind == "verify-fallback":
        (checkout / "greeting.txt").write_text("Owner edit after Apply\n")
        changed = delivery.cli("status", verify["runId"])
        assert changed["recovery"]["kind"] == "blocked" and "command" not in changed["recovery"], changed
        delivery.refuse("resume", delivery.handoff, "--verify-only", contains="Checkout differs")
        assert delivery.saved()[0] == record and len(delivery.spawns()) == 3
        resumed = delivery.cli("resume", delivery.handoff)
        delivery.retained(resumed, "Review", verify["runId"])
        archive = delivery.through(resumed, ("Apply", "Verify", "Archive"))
        expected = 7
    else:
        resumed = delivery.cli("resume", delivery.handoff, "--verify-only")
        delivery.retained(resumed, "Verify", verify["runId"])
        assert resumed["phaseModels"] == original_models
        assert resumed["execution"]["selection"] == failed["execution"]["selection"] == worker_selection(MIXED_PROVIDER)
        assert delivery.saved()[0]["args"]["verifyCheckpoint"]["fingerprint"] == saved_apply["fingerprint"]
        archive = delivery.through(resumed, ("Archive",))
        expected = 5
    assert resumed["attempt"] != failed["attempt"] and resumed["runId"] != failed["runId"]
    delivery.confirm(archive_done(delivery, archive))
    assert delivery.cli("status", failed["runId"])["execution"]["completion"] == completion
    assert len(delivery.spawns()) == expected and not marker.exists()
    reuse(delivery)


def reuse(delivery):
    (delivery.root / "block-reuse").touch()
    write_greeting_plan(delivery.change.parent / "reuse-checkout", "Reuse greeting", "reuse")
    launch = delivery.cli("start", "reuse-checkout")
    assert launch["runId"] and launch["handoff"] != delivery.handoff
    deadline = time.monotonic() + 35
    def acceptance():
        receipt = bounded_cli(delivery.cli, deadline, "status", launch["runId"])
        assert (receipt["handoff"], receipt["runId"], receipt["attempt"]) == (
            launch["handoff"], launch["runId"], launch["attempt"],
        ), receipt
        delivery.progress["operation"] = "checkout-reuse"
        return receipt["execution"].get("acceptance")
    result = until(acceptance, timeout=time_left(deadline))
    assert result["phase"] == "Review" and result["result"]["reason"] == "Reuse fixture blocked Review"


def hold_worker(delivery, worker):
    if delivery.bb("thread", "show", worker)["thread"]["archivedAt"]:
        delivery.bb("thread", "unarchive", worker)
    (delivery.root / "hold-worker").touch()
    delivery.bb("thread", "tell", worker, "LOOP_FIXTURE_HOLD")
    delivery.bb("thread", "wait", worker, "--status", "active", "--timeout", "25s")
    def accepted_hold():
        observed = delivery.history(worker, time.monotonic() + 8)
        holds = [row["data"]["requestId"] for row in observed if row["type"] == "client/turn/requested" and
                 any(part.get("text") == "LOOP_FIXTURE_HOLD" for part in row["data"]["input"])]
        return any(row["type"] == "turn/input/accepted" and row["data"].get("clientRequestId") in holds
                   for row in observed)
    delivery.progress["operation"] = "predecessor-hold"
    until(accepted_hold, timeout=20)


def decision_resume(receipt, ids, operation="revise"):
    return ["resume", receipt["runId"], "--attempt", receipt["attempt"],
            *(arg for key in ids for arg in ("--decision", key)), "--operation", operation]


@contextlib.contextmanager
def paused_command(delivery, command, thread_route, ordinal=1):
    """Stop one owner command inside a real SDK read, without changing its response."""
    paused = delivery.root / "sdk-read-paused"
    marker = delivery.root / "pause-sdk-read"
    marker.write_text(json.dumps(dict(route="/api/v1/threads/" + thread_route, ordinal=ordinal)))
    delivery.progress["operation"] = "competing-control"
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(raw_bb, {**delivery.instance.env, **delivery.context}, delivery.checkout,
                             "openspec-loop", *command)
        try:
            until(lambda: paused.exists() or future.done(), timeout=25)
            assert paused.exists() and not future.done()
            with capture_failure(delivery.progress):
                yield future
        finally:
            marker.unlink(missing_ok=True)
            paused.unlink(missing_ok=True)


def competing_result(future):
    result = future.result()
    assert result.returncode == 0
    status = json.loads(result.stdout)
    assert "previewDirective" not in status and not status["checkoutReleased"]
    return status


def decision_hold(delivery, applied, *, expected_runs=2, spawns=2):
    record, holds = delivery.saved()
    assert not holds and not record.get("closed") and not record.get("intent") and not delivery.native()
    assert len(record["executions"]) == expected_runs and len(delivery.spawns()) == spawns
    assert sum(row["action"] == "spawn-created" for row in boundary(delivery.root)) == spawns
    assert applied["execution"]["acceptance"] in record["acceptances"]
    original = [row["id"] for row in record["executions"][:2]]
    assert original[-1] == applied["runId"]
    assert [g["run"] for g in record["writerEvidence"]["grants"]] == original
    assert [row["runId"] for row in events(delivery.root) if row["action"] == "cleared"] == original
    delivery.progress.update(grants=len(record["writerEvidence"]["grants"]), workersCreated=spawns,
                             spawnRequests=spawns, nativeInvocations=0, checkoutReleased=False)
    delivery.hold()
    return record


def decision_case(delivery, control):
    root, instance = delivery.root, delivery.instance
    (root / "request-routine-revision").touch()
    (root / "record-revise-answers").touch()
    hold = root / "hold-revision-response"
    if control == "denied":
        (root / "late-apply-permission").touch()
    if control == "expired":
        hold.touch()
    launch = delivery.through(delivery.start(), ("Apply",))
    run = launch["runId"]
    worker = launch["execution"]["workerId"]
    answer = "Add a greeting regression test." + ('"' * 35000 if control == "rejected" else "")
    if control in ("expired", "denied"):
        delivery.event("accepted-revision", runId=run, stage="Apply")
        current = delivery.cli("status", run)
        assert not current["execution"].get("completion")
    else:
        current = delivery.finish(launch)
    request, = current["decisions"]
    assert request["required"] == "parent" and request["origin"] == "worker" and request["state"] == "unanswered"
    assert (request["handoff"], request["run"], request["attempt"], request["call"]) == (
        delivery.handoff, run, launch["attempt"], launch["execution"]["callId"])
    accepted = current["execution"]["acceptance"]
    assert accepted["result"]["destination"] == "escalate"
    assert accepted["requested"] == dict(kind="routine", planRevision=True,
        question="Add a regression test for the greeting?", evidence="The reviewed task omits a test for the agreed greeting.",
        consequence="Revise the test plan before implementation.")
    assert all(request[key] == value for key, value in accepted["requested"].items())
    ids = [request["id"]]
    resume = decision_resume(current, ids)
    resolve = ["answer", delivery.handoff, launch["attempt"], ids[0], "--source", "parent", "--answer", answer]
    if control == "denied":
        assert delivery.cli(*resolve) == {"accepted": True}
        applied, interaction, _ = deny_permission(delivery, launch)
        delivery.refuse(*resume, contains="BB permission denied")
        denial = decision_hold(delivery, applied)["executions"][-1]["latePermission"]
        assert (denial["interactionId"], denial["worker"], denial["call"]) == (
            interaction["id"], worker, accepted["call"])
        instance.restart()
        restored = delivery.cli("status", run)
        assert restored["stopReason"] == denial and restored["execution"]["acceptance"] == accepted
        decision, = restored["decisions"]
        assert decision["answer"] == answer and decision["state"] == "answered"
        assert decision_hold(delivery, applied)["executions"][-1]["latePermission"] == denial
        return
    if control == "expired":
        # Overlap two advances while Apply is still live. Discard the real answer acknowledgement.
        with paused_command(delivery, ["advance", run], worker + "/events") as first:
            delivery.progress["operation"] = "answer"
            subprocess.run([NODE, CLI, "openspec-loop", *resolve, "--json"], cwd=delivery.checkout,
                           env={**instance.env, **delivery.context}, stdout=subprocess.DEVNULL,
                           stderr=subprocess.PIPE, check=True, timeout=30)
            assert delivery.cli("advance", run)["runId"] == run
            assert not first.done()
        assert competing_result(first)["runId"] == run
        delivery.refuse(*resume, contains=("running", "completed", "settlement"))
        decision_hold(delivery, current)
        hold.unlink()
        current = delivery.finish(launch)
        delivery.notice(current)
        instance.restart()
    else:
        delivery.refuse(*resume, contains="Answer the pending decision")
        decision_hold(delivery, current)
        assert delivery.cli(*resolve) == {"accepted": True}
    applied = delivery.cli("status", run)
    assert applied["execution"]["acceptance"] == accepted
    resolution, = applied["decisions"]
    assert resolution["id"] == ids[0] and resolution["answer"] == answer and resolution["source"] == "parent"
    assert resolution["state"] == "answered" and resolution["openedAt"] <= resolution["answeredAt"]
    assert applied["governingDecisions"] == ids
    decision_hold(delivery, applied)
    route = delivery.owner + "/default-execution-options"
    if control == "conflict":
        # Add an actual second BB input after the original settlement read.
        with paused_command(delivery, resume, route) as stale:
            hold_worker(delivery, worker)
            inspected = delivery.cli("status", run)
            assert inspected.get("settling") or inspected.get("settlement")
            assert not stale.done()
        refused = stale.result()
        # A fresh settlement check can see the active worker before the reservation transaction.
        diagnostic = refused.stderr + refused.stdout
        target = f"Cannot verify Loop run {run} call {accepted['call']} worker {worker}: Settling: worker is not settled ("
        assert refused.returncode and (target in diagnostic or
                                       f"Loop evidence changed concurrently for {delivery.handoff}" in diagnostic)
        saved = decision_hold(delivery, applied)
        assert saved["executions"][-1]["dispatchObservation"]["kind"] == "conflict"
        instance.restart()
        # Read the journal before status can observe the contested turn again.
        assert delivery.saved()[0]["executions"][-1]["dispatchObservation"]["kind"] == "conflict"
        restored = delivery.cli("status", run)
        assert restored["decisions"] == applied["decisions"] and not restored["checkoutReleased"]
        assert decision_hold(delivery, applied)["executions"][-1]["dispatchObservation"]["kind"] == "conflict"
        return
    if control == "expired":
        pending, ids = expired_revision(delivery, applied, resume, route)
    elif control == "uncertain":
        # A competing resume has already read its prerequisites when the winner loses its reply.
        with paused_command(delivery, resume, route) as stale:
            (root / "drop-spawn-reply").touch()
            pending = delivery.cli(*resume)
            assert not stale.done()
    else:
        (root / "reject-launch-owner").write_text(delivery.owner)
        pending = delivery.cli(*resume)
    delivery.retained(pending, "Revise", run)
    delivery.observe(pending)
    assert pending["governingDecisions"] == ids
    assert [d["state"] for d in pending["decisions"]] == ["reserved"] * len(ids)
    assert all(d["operation"] == "revise" and d["reserved"]["run"] == pending["runId"] for d in pending["decisions"])
    if control == "uncertain":
        uncertain_decision(delivery, applied, pending, stale)
        return
    decision_hold(delivery, applied, expected_runs=3)
    if control == "rejected":
        assert pending["failedDispatch"] and pending["execution"]["state"] == "rejected"
        assert "Fixture catalog unavailable at launch recheck" in pending["execution"]["completion"]["error"]
    recovery = decision_resume(pending, ids)
    if control == "rejected":
        # The same read as the conflict control, with only compatible inspection.
        with paused_command(delivery, recovery, route) as live:
            assert delivery.cli("status", pending["runId"])["decisions"] == pending["decisions"]
            assert not live.done()
        ready = competing_result(live)
    else:
        ready = delivery.cli(*recovery)
    if control == "expired":
        assert ready["runId"] == pending["runId"] and ready["attempt"] == pending["attempt"]
        delivery.retained(ready, "Revise", run)
    else:
        delivery.retained(ready, "Revise", pending["runId"])
        assert delivery.cli("status", pending["runId"])["execution"]["completion"] == pending["execution"]["completion"]
    revised = delivery.finish(ready)
    assert revised["execution"]["acceptance"]["result"]["destination"] == "next"
    assert not revised["governingDecisions"] and all(d["state"] == "delivered" for d in revised["decisions"])
    assert [d["answeredAt"] for d in revised["decisions"]] == [d["answeredAt"] for d in pending["decisions"]]
    assert all(d["delivered"]["call"] == revised["execution"]["callId"] for d in revised["decisions"])
    received = delivery.event("revise-answers", runId=revised["runId"])["answers"]
    assert [a["id"] for a in received] == ids
    assert [a["operation"] for a in received] == ["revise"] * len(ids)
    assert received == [{key: d[key] for key in ("id", "answer", "source", "operation")} for d in revised["decisions"]]
    assert received[0]["answer"] == answer
    if control == "expired":
        assert received[1]["answer"] == "Keep the separate greeting file." and received[1]["source"] == "human"
    record, _ = delivery.saved()
    assert [row["id"] for row in record["answers"]] == ids
    assert len(record["executions"]) == (3 if control == "expired" else 4)
    assert len(record["writerEvidence"]["grants"]) == len(delivery.spawns()) == 3 and not delivery.native()
    assert [s["phase"] for s in delivery.spawns()] == ["Review", "Apply", "Revise"]
    delivery.progress.update(deliveredAnswers=len(received), grants=len(record["writerEvidence"]["grants"]), recovered=control)


def expired_revision(delivery, applied, resume, route):
    run, instance = applied["runId"], delivery.instance
    resolution, = applied["decisions"]
    # A separate, unapproved plan edit after the routine answer requires human direction.
    with (delivery.change / "design.md").open("a") as design:
        design.write("\nUse a separate greeting file.\n")
    delivery.refuse(*resume, contains=("decision", "drift", "revision"))
    observed = delivery.cli("status", run)
    unchanged, drift = observed["decisions"]
    assert unchanged == resolution and drift["state"] == "unanswered" and drift["origin"] == "drift"
    assert drift["required"] == "human" and drift["fingerprint"] and drift["call"] == resolution["call"]
    ids = [resolution["id"], drift["id"]]
    assert delivery.cli("answer", delivery.handoff, applied["attempt"], ids[1], "--source", "human",
                        "--answer", "Keep the separate greeting file.") == {"accepted": True}
    delivery.refuse(*resume, contains=("decision", ids[1]))
    decision_hold(delivery, applied)
    resume = decision_resume(applied, reversed(ids))
    with paused_command(delivery, resume, route) as stale:
        assert delivery.cli("status", run)["governingDecisions"] == ids
        assert delivery.cli("stop", run)["ownerStopped"]
        assert not stale.done()
    stopped = competing_result(stale)
    assert stopped["runId"] == run and stopped["ownerStopped"]
    delivery.refuse(*resume, contains="--after-stop")
    assert decision_hold(delivery, applied)["ownerStopped"]
    # The second options read is the launch recheck. Restart both services before BB dispatch.
    with paused_command(delivery, [*resume, "--after-stop"], route, 2) as lost:
        saved = delivery.saved()[0]
        reserved = saved["executions"][-1]
        assert reserved["predecessor"] == run and saved["submission"]["state"] == "reserved"
        assert not reserved.get("dispatchedAt") and not saved.get("boundRunId")
        assert not saved.get("ownerStopped")
        instance.restart()
    assert lost.result().returncode != 0
    pending = delivery.cli("status", reserved["id"])
    assert pending["execution"]["state"] == "reserved" and not pending["checkoutReleased"]
    delivery.observe(pending)
    assert delivery.cli("advance", run)["runId"] == reserved["id"]
    delivery.progress["operation"] = "dispatch-expiry"
    until(lambda: time.time() >= saved["submission"]["leaseUntil"] / 1000, timeout=65)
    delivery.refuse(*decision_resume(pending, ids[:1]), contains=("decision", "reserved"))
    delivery.refuse(*decision_resume(pending, ids, "continue"), contains="operation")
    return pending, ids


def uncertain_decision(delivery, applied, pending, stale):
    run = pending["runId"]
    assert pending["execution"]["state"] == "held" and not pending["execution"].get("workerId")
    dropped, = [e for e in boundary(delivery.root) if e["action"] == "spawn-reply-dropped"]
    created, = [e for e in boundary(delivery.root) if e["action"] == "spawn-created" and e["metadata"] == dropped["metadata"]]
    assert created["metadata"]["runId"] == run and created["metadata"]["attemptId"] == pending["attempt"]
    # The stale caller's second inventory can see the new worker before it sees the winning reservation.
    peer = stale.result()
    if peer.returncode:
        target = (f"Missing or conflicting BB identity for worker {created['worker']} "
                  f"in Loop run {applied['runId']} for call {applied['execution']['callId']}")
        assert target in peer.stderr + peer.stdout
    else:
        assert competing_result(stale)["runId"] == run
    delivery.event("waiting", runId=run, stage="Revise")
    request, = [e["data"] for e in delivery.history(created["worker"]) if e["type"] == "client/turn/requested"]
    assert request["source"] == "spawn" and request["originPluginId"] == "openspec-loop"
    saved = decision_hold(delivery, applied, expected_runs=3, spawns=3)
    assert hashlib.sha256(request["input"][0]["text"].encode()).hexdigest() == saved["executions"][-1]["promptDigest"]
    delivery.instance.restart()
    delivery.progress["operation"] = "dispatch-expiry"
    until(lambda: time.time() >= saved["submission"]["leaseUntil"] / 1000, timeout=65)
    for command in (["status", run], ["advance", run], ["resume", run],
                    decision_resume(pending, pending["governingDecisions"])):
        same = delivery.cli(*command)
        assert same["runId"] == run and same["execution"]["state"] == "held"
        assert same["quarantine"]["reason"] == "ambiguous-dispatch" and not same["checkoutReleased"]
        assert same["decisions"] == pending["decisions"]
    assert not delivery.panel(same)["canStop"]
    decision_hold(delivery, applied, expected_runs=3, spawns=3)


def drift_case(delivery):
    (delivery.root / "apply-drift").touch()
    (delivery.root / "revise-drift-plan").touch()
    apply = delivery.through(delivery.start(), ("Apply",))
    delivery.progress["operation"] = "initial-apply"
    applied = delivery.finish(apply)
    delivery.notice(applied)
    decision = applied["decision"]
    assert decision["planRevision"] and "answer" not in decision and applied["stopReason"]["kind"] == "revision", applied
    assert applied["stopReason"]["evidence"] == decision["evidence"]
    assert applied["execution"]["acceptance"]["result"]["destination"] == "next"
    assert applied["execution"]["acceptance"]["stop"] and len(delivery.spawns()) == 2
    assert (delivery.change / "tasks.md").read_text() == "- [ ] Implement a different greeting\n"
    drift, = applied["decisions"]
    assert drift["id"] == decision["id"] and drift["required"] == "human" and drift["origin"] == "drift" and drift["fingerprint"]
    assert not (delivery.checkout / "greeting.txt").exists()
    scoped = decision_resume(applied, [decision["id"]])
    delivery.refuse(*scoped, contains="Answer the pending decision")
    assert len(delivery.spawns()) == 2
    answer = "Keep the greeting contract and revise the implementation plan."
    delivery.cli("answer", delivery.handoff, applied["attempt"], decision["id"], "--source", "human", "--answer", answer)
    delivery.refuse("resume", delivery.handoff, contains=("decision", "Decision"))
    assert len(delivery.spawns()) == 2
    revised = delivery.cli(*scoped)
    delivery.retained(revised, "Revise", applied["runId"])
    delivery.observe(revised)
    archive = delivery.through(revised, ("Review", "Apply", "Verify", "Archive"))
    delivery.notice(delivery.cli("status", revised["runId"]))
    result = archive_done(delivery, archive)
    delivery.confirm(result)
    record, _ = delivery.saved()
    assert record["reviewedDecision"] == record["revisedDecision"] == decision["id"]
    assert result["decision"]["answer"] == answer and len(delivery.spawns()) == 7
    assert (Path(result["outcome"]["archive"]) / "tasks.md").read_text() == "- [x] Create greeting.txt\n"


def closed_case(delivery, case):
    phase = "Archive" if case == "close-archive" else "Apply"
    (delivery.root / ("close-archive" if phase == "Archive" else "close-apply")).touch()
    sequence = ("Apply", "Verify", "Archive") if phase == "Archive" else ("Apply",)
    if phase == "Archive":
        (delivery.root / "pause-before-helper").touch()
    launch = delivery.through(delivery.start(), sequence)
    if phase == "Archive":
        delivery.event("cleared", stage=phase, runId=launch["runId"])
        authorization = json.dumps(dict(handoff=delivery.handoff, attempt=launch["attempt"], phase="Archive",
                                        action="authorize", pid=os.getpid()))
        delivery.refuse("phase", authorization, contains="project thread", context={})
        delivery.refuse("phase", authorization, contains="attachment")
        prior = delivery.saved()[0]["executions"][-2]["attachment"]["workerId"]
        delivery.refuse("phase", authorization, contains="attachment", context={"BB_THREAD_ID": prior})
        assert "intent" not in delivery.saved()[0] and not delivery.native()
        (delivery.root / "pause-before-helper").unlink()
    if phase == "Archive":
        delivery.progress["operation"] = "archive-escalation"
    completed = delivery.finish(launch)
    delivery.notice(completed)
    acceptance = completed["execution"]["acceptance"]
    assert acceptance["result"]["destination"] == "escalate"
    record, holds = delivery.saved()
    assert not record.get("intent") and not holds and not delivery.native()
    if phase == "Archive":
        assert acceptance in record["acceptances"] and acceptance["run"] == launch["runId"] == record["executions"][-1]["id"]
        assert all(record["latest"][key] == acceptance[key] for key in ("phase", "call", "attempt", "child", "result"))
        assert record["latest"].get("acceptanceId") == acceptance.get("acceptanceId")
        delivery.observe(completed)
        delivery.progress.update(priorProgress="archive-escalation", operation="native-archive")
        # The fixture owner's explicit move is separate from the plugin's native helper.
        subprocess.run(["openspec", "archive", "show-greeting", "--yes", "--json"], cwd=delivery.checkout,
                       env=delivery.instance.env, check=True, capture_output=True, timeout=25)
        assert not delivery.change.exists()
    else:
        assert completed["decision"]["question"] == "Which authentication method?", completed["decision"]
        assert "answer" not in completed["decision"], completed["decision"]
        assert (delivery.checkout / "partial.txt").exists(), "The fixture Apply did not leave its partial edit"
    write_greeting_plan(delivery.change.parent / "next-change", "Next greeting", "next")
    before = inventory(delivery.checkout)
    if case == "stale-release":
        stale_release(delivery, completed, before)
        return
    key = completed["runId"] if phase == "Archive" else delivery.handoff
    closed = delivery.cli("close", key)
    assert closed["disposition"] == "owner-closed" and closed["checkoutReleased"], closed
    assert closed["execution"]["completion"] == completed["execution"]["completion"]
    assert closed["ownerClosure"]["callId"] == completed["execution"]["callId"]
    assert closed["ownerClosure"]["child"] == completed["execution"]["workerId"]
    delivery.observe(closed)
    assert inventory(delivery.checkout) == before
    for op in ("status", "close", "resume"):
        for key in (completed["runId"], delivery.handoff):
            assert delivery.cli(op, key) == closed
    (delivery.root / "pause-first").touch()
    launched = delivery.cli("start", "next-change")
    assert launched["handoff"] != delivery.handoff and launched["phase"] == "Review"
    assert inventory(delivery.checkout) == before and not delivery.native()
    delivery.progress["checkoutReleased"] = True


def stale_release(delivery, completed, before):
    instance = delivery.instance
    other = parent(instance)
    delivery.refuse("start", "next-change", contains="is claimed by", context=other)
    # A real lifecycle-owned child remains active during owner deletion.
    (delivery.root / "hold-worker").touch()
    spawned = delivery.bb("thread", "spawn", "--project", instance.project_id, "--environment", delivery.environment,
                          "--provider", WORKER_PROVIDER, "--model", WORKER_MODEL, "--lifecycle-owner-thread", delivery.owner,
                          "--visibility", "hidden", "--prompt", "LOOP_FIXTURE_HOLD")
    held = spawned.get("thread", spawned)["id"]
    delivery.bb("thread", "wait", held, "--status", "active", "--timeout", "25s")
    before_requests = [e for e in instance.thread_events(held) if e["type"] == "client/turn/requested"]
    assert len(before_requests) == 1
    (delivery.root / "observe-deleted-thread-reads").touch()
    delivery.bb("thread", "delete", delivery.owner, "--yes", "--confirm-child-threads")
    tracked = [delivery.owner, held] + [e["attachment"]["workerId"] for e in delivery.saved()[0]["executions"]]
    bb_db = instance.root / "instance/bb.db"
    with contextlib.closing(sqlite3.connect(bb_db.as_uri() + "?mode=ro", uri=True, timeout=5)) as db:
        # BB's public event route returns 404 for deleted threads. Check deletion
        # and the last request independently before asking Loop for stale release.
        placeholders = ",".join("?" for _ in tracked)
        live, = db.execute(f"SELECT COUNT(*) FROM threads WHERE id IN ({placeholders}) AND deleted_at IS NULL",
                           tracked).fetchone()
        requests, = db.execute("SELECT COUNT(*) FROM events WHERE thread_id=? AND type=?",
                               (held, "client/turn/requested")).fetchone()
        live_terminals, = db.execute(
            "SELECT COUNT(*) FROM terminal_sessions WHERE environment_id=? AND status <> ?",
            (delivery.environment, "exited")).fetchone()
    assert live == 0 and requests <= len(before_requests) and live_terminals == 0
    delivery.progress.update(deletedThreadsVerified=len(tracked), liveTerminals=live_terminals)
    (delivery.root / "pause-first").touch()
    launched = delivery.cli("start", "next-change", context=other)
    assert launched["handoff"] != delivery.handoff and launched["phase"] == "Review"
    step, = launched["automaticSteps"]
    assert step["kind"] == "stale-release" and step["released"] == delivery.handoff
    record, holds = delivery.saved()
    assert record["closed"] is True and record["staleRelease"]["by"] == other["BB_THREAD_ID"] and not holds
    accepted = completed["execution"]["acceptance"]
    assert accepted in record["acceptances"] and "ownerClosure" not in record
    assert all(record["latest"][key] == accepted[key] for key in ("phase", "call", "attempt", "child", "result"))
    assert len(delivery.spawns()) == 2 and inventory(delivery.checkout) == before
    delivery.progress["checkoutReleased"] = True


def closeout_case(delivery, case):
    root = delivery.root
    (root / "pause-after-helper").touch()
    if case == "content":
        (root / "drop-response").touch()
    archive = delivery.through(delivery.start(), ("Apply", "Verify", "Archive"))
    delivery.event("live-archive", stage="Archive")
    record, holds = delivery.saved()
    intent = record["intent"]
    assert holds == [(delivery.handoff, intent["id"])] and not record.get("outcome")
    assert Path(intent["destination"]).is_dir() and not delivery.change.exists()
    changed = delivery.specs / "arrival/spec.md"
    original = next(row for row in delivery.baseline if row["path"] == "arrival/spec.md")[case]
    if case == "content":
        changed.write_text("Owner edit after the move\n")
        expected, actual = original, hashlib.sha256(changed.read_bytes()).hexdigest()
    else:
        changed.chmod(changed.stat().st_mode ^ 0o100)
        expected, actual = format(original, "o"), format(changed.stat().st_mode, "o")
    before = inventory(delivery.checkout)
    (root / "pause-after-helper").unlink()
    result = archive_done(delivery, archive)
    reason = f"{changed} expected {case} {expected}, observed {actual}"
    assert result["disposition"] == "inspection" and result["inspection"]["differences"] == [reason], result
    assert result["inspectionReason"] == reason and not result["checkoutReleased"] and not result.get("outcome")
    assert not result["execution"].get("acceptance")
    for op in ("resume", "status"):
        repeat = delivery.cli(op, delivery.handoff)
        assert repeat["runId"] == result["runId"] and repeat["inspection"]["differences"] == [reason]
        assert not repeat["checkoutReleased"]
    assert delivery.saved()[1] == holds and inventory(delivery.checkout) == before
    assert len(delivery.spawns()) == 4 and len(delivery.native()) == 1
    delivery.hold()
    delivery.progress["nativeInvocations"] = 1


def archive_dispatch(delivery, control):
    root = delivery.root
    verify = delivery.finish(delivery.through(delivery.start(), ("Apply", "Verify")))
    delivery.notice(verify)
    if control == "uncertain":
        (root / "drop-spawn-reply").touch()
    else:
        (root / "reject-launch-owner").write_text(delivery.owner)
    rejected = delivery.advance(verify, "Archive")
    run = rejected["runId"]
    before = inventory(delivery.checkout)
    saved, holds = delivery.saved()
    assert not holds and not saved.get("intent") and not saved.get("outcome") and not saved.get("closed")
    assert delivery.change.is_dir() and inventory(delivery.specs) == delivery.baseline
    accepted = verify["execution"]["acceptance"]
    assert accepted in saved["acceptances"]
    assert all(saved["latest"][key] == accepted[key] for key in ("phase", "call", "attempt", "child", "result"))
    assert rejected["disposition"] == "pending" and not rejected["checkoutReleased"], rejected
    delivery.progress.update(phase="Archive", state=rejected["execution"]["state"], checkoutReleased=False)
    view = delivery.panel(rejected)
    assert view["workerId"] is None and not view["active"] and not view["canStop"] and view["diagnostic"]
    assert not delivery.native()
    assert not rpc(delivery.bb, root, "loopStopRun",
                   dict(ownerThreadId=delivery.owner, runId=run, handoffId=delivery.handoff,
                        target="running", workerId=verify["execution"]["workerId"]))["cancellationRecorded"]
    if control == "uncertain":
        assert rejected["execution"]["state"] == "held" and not rejected.get("failedDispatch")
        assert not rejected["execution"].get("completion")
        assert "Fixture lost the successful BB spawn reply" in rejected["execution"]["diagnostic"]
        assert len(delivery.spawns()) == 4
        dropped, = [e for e in boundary(root) if e["action"] == "spawn-reply-dropped"]
        spawned, = [e for e in boundary(root) if e["action"] == "spawn-created" and
                    e["metadata"] == dropped["metadata"]]
        assert spawned["metadata"]["runId"] == run and spawned["worker"]
        delivery.event("waiting", stage="Archive", runId=run)
        requests = [row["data"] for row in delivery.history(spawned["worker"])
                    if row["type"] == "client/turn/requested"]
        spawn, = requests
        assert spawn["source"] == "spawn" and spawn["originPluginId"] == "openspec-loop"
        delivery.instance.restart()
        for op in ("status", "resume", "advance"):
            same = delivery.cli(op, run)
            assert same["runId"] == run
            assert same["execution"]["state"] == "held" and not same["checkoutReleased"], same
            assert not same["execution"].get("workerId")
        assert delivery.panel(same) == view
        delivery.refuse("close", run, contains=(spawned["worker"], "unproven quarantine"))
        assert not any(e.get("action") == "cleared" and e.get("runId") == run for e in events(root))
        assert not delivery.saved()[0].get("closed") and len(delivery.spawns()) == 4
    else:
        assert rejected["failedDispatch"] is True and rejected["execution"]["state"] == "rejected"
        assert not rejected["execution"].get("acceptance") and not rejected["execution"].get("dispatchedAt")
        assert "Fixture catalog unavailable at launch recheck" in rejected["execution"]["completion"]["error"], rejected
        assert sum(row["action"] == "rejected-launch-check" for row in boundary(root)) == 1
        assert len(delivery.spawns()) == 3
        if control == "predecessor":
            worker = verify["execution"]["workerId"]
            hold_worker(delivery, worker)
            delivery.refuse("close", run, contains=worker)
            assert not delivery.saved()[0].get("closed") and delivery.panel(delivery.cli("status", run)) == view
        else:
            assert delivery.panel(delivery.cli("status", run)) == view
            assert view["closeout"] == {"archiveConfirmed": False, "checkoutReleased": False}
            closed = delivery.cli("close", run)
            assert closed["disposition"] == "owner-closed" and closed["checkoutReleased"], closed
            assert closed["ownerClosure"]["child"] is None
            assert closed["ownerClosure"]["reason"] == rejected["execution"]["completion"]["error"]
            assert delivery.panel(delivery.cli("status", run)) == {
                **view, "closeout": {"archiveConfirmed": False, "checkoutReleased": True},
            }
            delivery.progress["checkoutReleased"] = True
        assert len(delivery.spawns()) == 3
    assert not delivery.native() and inventory(delivery.checkout) == before
    delivery.progress["nativeInvocations"] = 0


def fresh_case(delivery, initial, driver):
    root, owner = delivery.root, delivery.owner
    review_id = initial["runId"]
    assert initial["previewDirective"] == directive(delivery.handoff)
    message, = assistant_messages(delivery.history(owner))
    assert message["data"]["item"]["text"].splitlines()[-1] == initial["previewDirective"]
    delivery.event("cleared", stage="Review", runId=review_id)
    assert delivery.bb("thread", "show", owner)["thread"]["status"] == "idle"
    delivery.worker(delivery.cli("status", review_id), "Review", None, terminal=False)
    def progress_count():
        raw = delivery.instance.thread_events(owner, time.monotonic() + 8)
        return "".join(row["data"]["delta"] for row in raw if row["type"] == "item/agentMessage/delta").count(
            f"Loop {review_id} is running (Review).")
    delivery.bb("thread", "tell", owner, "How’s it going?")
    delivery.progress["operation"] = "parent-progress"
    until(lambda: progress_count() == 1, timeout=30)
    delivery.bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s")
    delivery.bb("thread", "tell", owner, "Send ongoing updates in chat while the run is active.")
    delivery.progress["operation"] = "parent-follow-up"
    until(lambda: progress_count() == 2, timeout=30)
    assert delivery.bb("thread", "show", owner)["thread"]["status"] == "active"
    (root / "pause-first").unlink()
    delivery.event("live-archive", stage="Archive")
    before, holds = delivery.saved()
    archive = before["executions"][-1]["id"]
    assert holds == [(delivery.handoff, before["intent"]["id"])] and not before.get("outcome")
    pending = delivery.cli("resume", delivery.handoff)
    assert (pending.get("settling") or pending.get("settlement")) and not pending.get("outcome"), pending
    assert not pending["checkoutReleased"] and pending["runId"] == archive
    assert len(delivery.native()) == 1
    driver.arm()
    (root / "pause-after-helper").unlink()
    final = driver.completion("archive-release")
    assert final["runId"] == archive
    delivery.confirm(final)
    chain = delivery.saved()[0]["executions"]
    assert [e["phase"] for e in chain] == ["Review", "Apply", "Verify", "Archive"]
    previous = None
    worker_turns = 0
    for row in chain:
        status = delivery.cli("status", row["id"])
        worker_events = delivery.worker(status, row["phase"], previous)
        worker_turns += sum(e["type"] == "turn/completed" for e in worker_events)
        delivery.notice(status)
        if row["phase"] != "Archive":
            delivery.event("assignment-checked", stage=row["phase"], runId=row["id"])
        if row["phase"] in ("Apply", "Verify"):
            assert status["execution"]["acceptance"]["result"]["reason"] == f"fixture-{row['phase'].lower()}-change"
            trace, _ = delivery.trace()
            worker_actions = [e["action"] for e in trace if e.get("thread") == status["execution"]["workerId"] and
                              e["action"] != "waiting"]
            assert worker_actions[:2] == ["cleared", "opened"]
        previous = row["id"]
    delivery.event("retired-observe-rejected", runId=archive)
    assert delivery.event("cleared", stage="Archive", runId=archive)["nextAction"]["kind"] == "run-helper"
    assert not final["execution"].get("acceptance")
    # A tagged duplicate has its own budget and cannot supply genuine evidence.
    driver.replay("closed-replay", final["notice"], archive)
    delivery.bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s")
    raw = delivery.history(owner)
    replay, = [e for e in raw if e["type"] == "client/turn/requested" and not e["data"].get("originPluginId")
               and any("LOOP_FIXTURE_INJECTED_NOTICE" in p.get("text", "") and final["notice"] in p["text"]
                       for p in e["data"]["input"])]
    assert accepted_notice(raw, replay)
    rows, complete = delivery.trace()
    assert complete
    runs = delivery.instance.loop_attempts(owner, delivery.handoff)
    counts = verify_delivery(rows, raw, owner, initial, runs, updates=True, concurrent={review_id})
    counts["workerTurns"] = worker_turns
    assert counts["injectedReports"] == counts["injectedAdvances"] == 1
    delivery.progress["deliveryCounts"] = counts
    assert delivery.cli("advance", archive)["outcome"] == final["outcome"]
    assert delivery.cli("resume", delivery.handoff)["outcome"] == final["outcome"]
    assert len(delivery.spawns()) == 4 and len(delivery.native()) == 1
    (root / "owner").unlink()
    reuse(delivery)
def model_case(instance, progress):
    root, bb, base = instance.root, instance.bb, instance.base
    phase_models_checks(root, bb, instance.env, instance.checkout, instance.url, instance.machine,
                        instance.project_id, instance.case)
    if instance.case == "phase-models-no-primary":
        phase_models_browser(root, bb, instance.env, instance.checkout, instance.url, instance.machine, instance.project_id)
        return
    mixed, unknown = worker_selection(MIXED_PROVIDER), worker_selection(UNKNOWN_PROVIDER)
    def preference(project_id, selection):
        rpc(bb, root, "savePreferences", dict(projectId=project_id, phases=["Verify"], selection=selection), base)
    preference(None, mixed)
    unknown_delivery = Delivery(instance, progress, parent(instance, UNKNOWN_PROVIDER))
    assert any(event["type"] == "turn/completed" and event["data"]["status"] == "completed"
               for event in instance.thread_events(unknown_delivery.owner))
    failure = unknown_delivery.refuse("start", "show-greeting", contains="BB could not verify the reasoning level")
    for phase in ("Review", "Revise", "Apply", "Archive"):
        assert f"supported override for {phase}" in (failure.stdout + failure.stderr)
    assert "supported override for Verify" not in (failure.stdout + failure.stderr)
    path = root / "instance/plugins/openspec-loop/data.db"
    with contextlib.closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        assert db.execute("SELECT COUNT(*) FROM workflow_handoffs").fetchone()[0] == 0
    assert not [r for r in boundary(root) if r["action"] == "spawn-request"]
    delivery = Delivery(instance, progress)
    (root / "close-archive").touch()
    current = delivery.start()
    for phase in ("Review", "Apply", "Verify", "Archive"):
        completed = delivery.finish(current)
        assert completed["execution"]["selection"] == (mixed if phase == "Verify" else worker_selection())
        if phase != "Archive":
            current = delivery.advance(completed, {"Review": "Apply", "Apply": "Verify", "Verify": "Archive"}[phase])
    assert len(delivery.spawns()) == 4 and not delivery.native()
    second = root / "second-project"
    second.mkdir()
    project = bb("project", "create", "--name", "Second Loop project", "--root", str(second),
                 "--machine", instance.machine["id"])
    second_id = project.get("project", project)["id"]
    personal = next(p for p in bb("project", "list", "--include-personal") if p["kind"] == "personal")
    preference(second_id, unknown)
    preference(personal["id"], unknown)
    assert rpc(bb, root, "readSettings", context=base) == {
        "all": {"Verify": mixed}, "projects": {second_id: {"Verify": unknown}, personal["id"]: {"Verify": unknown}},
    }
    for key in (None, second_id, personal["id"]):
        preference(key, None)
    assert rpc(bb, root, "readSettings", context=base) == {"all": {}, "projects": {}}


def interrupt(delivery, launch, *, via_panel=False):
    run = launch["runId"]
    worker = launch["execution"]["workerId"]
    delivery.event("cleared", stage=launch["phase"], runId=run)
    active = delivery.cli("status", run)
    delivery.worker(active, launch["phase"], launch["execution"]["predecessor"], terminal=False)
    assert delivery.panel(active)["canStop"]
    if via_panel:
        stop = dict(ownerThreadId=delivery.owner, handoffId=delivery.handoff,
                    runId=run, workerId=worker, target="running")
        assert not rpc(delivery.bb, delivery.root, "loopStopRun", {**stop, "target": "queued"})["cancellationRecorded"]
        assert not delivery.cli("status", run)["execution"].get("cancellation")
        assert rpc(delivery.bb, delivery.root, "loopStopRun", stop)["cancellationRecorded"]
        assert not rpc(delivery.bb, delivery.root, "loopStopRun", stop)["cancellationRecorded"]
    else:
        status = delivery.cli("stop", run)
        assert status["execution"]["cancellation"]["workerId"] == worker and not status["checkoutReleased"]
    ended = delivery.finish(launch, require_acceptance=False)
    assert ended["execution"]["completion"]["kind"] in ("interrupted", "cancelled"), ended
    assert ended["execution"]["cancellation"]["source"] == ("external" if via_panel else "owner")
    assert ended["execution"]["cancellation"]["state"] == "acknowledged"
    assert not ended["execution"].get("acceptance") and not ended["checkoutReleased"]
    return ended


def ownership_case(delivery):
    instance, root = delivery.instance, delivery.root
    other_path = root / "other"
    other_path.mkdir()
    other = parent(instance, directory=other_path)
    moved = delivery.bb("thread", "show", other["BB_THREAD_ID"])["environment"]["id"]
    assert delivery.environment != moved
    (root / "pause-first").touch()
    launch = delivery.cli("start", "show-greeting", "--checkout", str(delivery.checkout))
    delivery.handoff = launch["handoff"]
    alias = root / "checkout-alias"
    alias.symlink_to(delivery.checkout, target_is_directory=True)
    replay = delivery.cli("start", "show-greeting", "--checkout", str(alias))
    assert all(launch[key] == replay[key] for key in ("runId", "handoff", "attempt"))
    assert delivery.saved()[0]["request"]["checkout"] == str(delivery.checkout)
    worker = launch["execution"]["workerId"]
    delivery.refuse("stop", launch["runId"], contains="owning parent", context=other)
    delivery.refuse("advance", launch["runId"], contains="owning parent", context={"BB_THREAD_ID": worker})
    delivery.refuse("close", launch["runId"], contains="thread", context={})
    assert rpc(delivery.bb, root, "loopRunView",
               dict(ownerThreadId=other["BB_THREAD_ID"], runId=launch["runId"]))["run"] is None
    assert rpc(delivery.bb, root, "loopDeliveryView", dict(ownerThreadId=other["BB_THREAD_ID"],
               handoffId=delivery.handoff, runId=launch["runId"]))["delivery"] is None
    stopped = interrupt(delivery, launch, via_panel=True)
    (root / "pause-first").unlink()
    instance.restart()
    restored = delivery.cli("status", stopped["runId"])
    assert restored["execution"]["completion"] == stopped["execution"]["completion"]
    assert restored["execution"]["cancellation"] == stopped["execution"]["cancellation"]
    assert not restored["checkoutReleased"] and len(delivery.spawns()) == 1
    def move(to):
        with contextlib.closing(sqlite3.connect(root / "instance/bb.db", timeout=5)) as db:
            updated = db.execute("UPDATE threads SET environment_id=? WHERE id=?", (to, delivery.owner))
            assert updated.rowcount == 1
            db.commit()
        assert delivery.bb("thread", "show", delivery.owner)["environment"]["id"] == to
    move(moved)
    try:
        delivery.refuse("resume", delivery.handoff, contains="environment")
        execution, = delivery.saved()[0]["executions"]
        assert execution["id"] == stopped["runId"] and len(delivery.spawns()) == 1
    finally:
        move(delivery.environment)
    (root / "pause-first").touch()
    resumed = delivery.cli("resume", delivery.handoff)
    delivery.retained(resumed, "Review", stopped["runId"])
    assert resumed["attempt"] != stopped["attempt"] and len(delivery.spawns()) == 2
    assert not rpc(delivery.bb, root, "loopStopRun", dict(ownerThreadId=delivery.owner, runId=launch["runId"],
                   handoffId=delivery.handoff, target="running", workerId=worker))["cancellationRecorded"]
    interrupt(delivery, resumed)
    (root / "pause-first").unlink()


def retention_case(delivery):
    delivery.refuse("start", "missing-change", contains="Write the plan in the parent first.")
    assert not delivery.instance.loop_records(delivery.owner)
    assert not any(e["action"] == "spawn-request" for e in boundary(delivery.root))
    (delivery.root / "drop-before-spawn").touch()
    missing = delivery.start()
    assert missing["execution"]["state"] == "held" and not missing["execution"].get("workerId")
    assert delivery.panel(missing)["diagnostic"]
    assert len(delivery.spawns()) == 1
    assert not any(e["action"] == "spawn-created" for e in boundary(delivery.root))
    delivery.refuse("close", missing["runId"], contains=("dispatch", "unproven quarantine"))
    abandoned = delivery.cli("close", delivery.handoff, "--abandon-unbound", missing["attempt"])
    assert abandoned["disposition"] == "owner-closed" and abandoned["checkoutReleased"]
    assert abandoned["runId"] == missing["runId"] and "outcome unknown" in abandoned["ownerClosure"]["reason"]
    assert len(delivery.spawns()) == 1

    (delivery.root / "drop-spawn-reply").touch()
    uncertain = delivery.start()
    run = uncertain["runId"]
    assert uncertain["execution"]["state"] == "held" and not uncertain["execution"].get("workerId")
    assert not uncertain.get("failedDispatch")
    assert delivery.panel(uncertain)["diagnostic"]
    delivery.retained(uncertain, "Review", None)
    stale = delivery.cli("start", "show-greeting")
    assert stale["runId"] == run and len(delivery.spawns()) == 1
    created, = [e for e in boundary(delivery.root) if e["action"] == "spawn-created"]
    assert created["worker"] and created["metadata"]["runId"] == run
    dispatch_expires = delivery.saved()[0]["submission"]["leaseUntil"] / 1000
    delivery.instance.restart()
    delivery.progress["operation"] = "dispatch-expiry"
    until(lambda: time.time() >= dispatch_expires, timeout=65)
    for op in ("status", "resume", "advance"):
        result = delivery.cli(op, run)
        assert result["runId"] == run
        assert result["execution"]["state"] == "held" and not result["checkoutReleased"]
        assert result["quarantine"]["reason"] == "ambiguous-dispatch"
    delivery.refuse("close", run, contains=("dispatch", "unproven quarantine"))
    delivery.refuse("close", delivery.handoff, "--abandon-unbound", "wrong-attempt", contains="attempt")
    assert len(delivery.spawns()) == 1 and not delivery.native()
    assert not any(e.get("runId") == run and e["action"] == "cleared" for e in events(delivery.root))
    record, holds = delivery.saved()
    assert not record.get("closed") and not record["writerEvidence"]["grants"] and not holds


def deny_permission(delivery, launch):
    worker = launch["execution"]["workerId"]
    def pending():
        events = delivery.instance.thread_events(worker)
        approvals = [row["data"]["interaction"] for row in events if row["type"] == "system/interaction/lifecycle"
                     and row["data"]["interaction"]["payload"]["kind"] == "approval"
                     and row["data"]["interaction"]["status"] == "pending"]
        return approvals[0] if approvals else None
    delivery.progress["operation"] = "permission-request"
    interaction = until(pending, timeout=30)
    path = f"/api/v1/threads/{worker}/interactions/{interaction['id']}/resolve"
    request(delivery.instance, path, {"decision": "deny"})
    result = delivery.finish(launch)
    trace = delivery.instance.thread_events(worker)
    assert any(row["type"] == "system/interaction/lifecycle" and row["data"]["interaction"]["id"] == interaction["id"]
               and (row["data"]["interaction"].get("resolution") or {}).get("decision") == "deny" for row in trace)
    assert delivery.event("permission-response", runId=launch["runId"])["response"]["outcome"]["optionId"] == "deny"
    subject = interaction["payload"]["subject"]
    assert subject["kind"] == "command", subject
    operation = [row for row in trace if row["type"] in ("item/started", "item/completed") and
                 row["data"]["item"]["id"] == subject["itemId"]]
    ended, = [row for row in operation if row["type"] == "item/completed"]
    assert ended["scope"]["turnId"] == result["execution"]["completion"]["turnId"]
    assert ended["data"]["item"]["approvalStatus"] == "denied", operation
    assert all(row["data"]["item"]["status"] == "pending" for row in operation if row["type"] == "item/started")
    delivery.progress["permissionDenialVerified"] = True
    return result, interaction, trace


def permission_case(delivery):
    (delivery.root / "permission-probe").touch()
    launch = delivery.start()
    result, interaction, trace = deny_permission(delivery, launch)
    refused = delivery.cli("advance", launch["runId"])
    assert refused["stopReason"]["kind"] == "permission" and interaction["id"] in refused["stopReason"]["evidence"]
    assert refused["runId"] == result["runId"] and not refused["checkoutReleased"] and len(delivery.spawns()) == 1
    try:
        resumed = delivery.cli("resume", delivery.handoff)
    except RuntimeError as error:
        operations = [{key: row[key] for key in ("type", "scope", "data")} for row in trace
                      if row["type"] in ("item/started", "item/completed") and
                      row["data"]["item"]["type"] in ("toolCall", "commandExecution", "fileChange")]
        raise AssertionError({"workerOperations": operations}) from error
    delivery.retained(resumed, "Review", launch["runId"])
    delivery.finish(resumed)
    assert len(delivery.spawns()) == 2 and not delivery.native()


def node_free(instance):
    root = instance.root
    instance.server_env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
    for program in ("node", "bb"):
        assert shutil.which(program, path=instance.server_env["PATH"]) is None
    # BB adds the directory of a runtime named node to its own PATH.
    instance.server_runtime = str(root / "standalone-runtime")
    shutil.copy2(NODE, instance.server_runtime)
    host_bin = root / "host-bin"
    host_bin.mkdir()
    codex = host_bin / "codex"
    codex.write_text("#!/bin/sh\nexec " + shlex.join([NODE, str(REPO / "tests/fixtures/codex-catalog.mjs")]) + "\n")
    codex.chmod(0o755)
    instance.env["PATH"] = str(host_bin) + os.pathsep + instance.env["PATH"]
    subprocess.run(["git", "-c", "user.name=Loop Fixture", "-c", "user.email=fixture@example.invalid",
                    "commit", "-qm", "Fixture root", "--allow-empty"], env=instance.env,
                   cwd=instance.checkout, check=True, timeout=20)


def run(root, case, control, progress, cleanup=None):
    instance = DisposableBB(root, enable_workflows=False, separate_host_data_dir=case == "phase-models-no-primary",
                            extra_env=packaged_observer(root))
    instance.case = case
    if cleanup is not None:
        cleanup.update(instance.cleanup)
        instance.cleanup = cleanup
    prepare(instance)
    if case == "node-free-path" and control == "default":
        node_free(instance)
    try:
        with instance, capture_failure(progress):
            setup(instance)
            if case.startswith("phase-models"):
                model_case(instance, progress)
                return
            if case == "fresh":
                driver = ScriptedDelivery(instance, {}, 180, events)
                for flag in ("pause-first", "pause-after-helper",
                             "check-retired-observe", "check-assignment-delivery", "overlap-advance"):
                    (root / flag).touch()
                ctx = parent(instance, prompt="LOOP_FIXTURE_START")
                delivery = Delivery(instance, progress, ctx)
                launch = json.loads((root / "submission.json").read_text())
                delivery.handoff = launch["handoff"]
                driver.parent = delivery.owner
                driver.wait("submission", lambda _: driver.handoff)
                fresh_case(delivery, launch, driver)
                return
            ctx = parent(instance, permission="accept-edits") if control in ("permission", "denied") else None
            delivery = Delivery(instance, progress, ctx)
            if case.startswith("verify-"):
                verify_case(delivery, case)
            elif case == "apply-drift":
                drift_case(delivery)
            elif case in ("decision-race", "decision-uncertain"):
                decision_case(delivery, "uncertain" if case == "decision-uncertain" else control)
            elif case in ("close-apply", "close-archive", "stale-release"):
                closed_case(delivery, case)
            elif case in ("content", "mode"):
                closeout_case(delivery, case)
            elif case == "archive-dispatch":
                archive_dispatch(delivery, control)
            elif case == "ownership":
                ownership_case(delivery)
            elif case == "retention":
                retention_case(delivery)
            elif control == "permission":
                permission_case(delivery)
            elif case == "node-free-path":
                (root / "pause-first").touch()
                launch = delivery.start()
                stopped = interrupt(delivery, launch)
                assert delivery.cli("status", launch["runId"])["runId"] == stopped["runId"]
                assert len(delivery.spawns()) == 1
    finally:
        first_error = sys.exc_info()[0]
        instance.cleanup["workersStopped"] = None
        try:
            instance.cleanup["workersStopped"] = disposable_workers_stopped(root)
        except Exception:
            instance.cleanup.setdefault("errors", []).append("worker-scan")
            if first_error is None:
                raise
        if first_error is not None:
            with contextlib.suppress(Exception):
                progress["afterFailure"] = passive_counts(root)
        else:
            counts = passive_counts(root)
            assert counts["stockAttempts"] == 0
            progress.update({key: value for key, value in counts.items() if isinstance(value, int)})
            assert instance.cleanup == {"portsClosed": True, "servicesStopped": True, "workersStopped": True}, instance.cleanup


def controls(case):
    if case == "decision-race":
        return ("expired", "conflict", "denied", "rejected")
    if case == "archive-dispatch":
        return ("rejected", "uncertain", "predecessor")
    if case == "node-free-path":
        return ("default", "permission")
    return ("default",)


def main(argv=None):
    stop_on_signals()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", choices=CASES)
    parser.add_argument("--control", help="Run one subcase for diagnosis")
    args = parser.parse_args(argv)
    if args.control and (not args.case or args.control not in controls(args.case)):
        parser.error("--control requires a case containing that control")
    failed = False
    for case in (args.case,) if args.case else CASES:
        for control in (args.control,) if args.control else controls(case):
            start = time.monotonic()
            progress, cleanup = dict(operation="setup"), {}
            root, error = None, None
            try:
                with tempfile.TemporaryDirectory(prefix="loop-stock-") as directory, capture_failure(progress):
                    root = Path(directory)
                    pinned = "v" + (REPO / ".node-version").read_text().strip()
                    assert subprocess.check_output([NODE, "--version"], text=True, stderr=subprocess.PIPE,
                                                   timeout=5).strip() == pinned
                    assert json.loads((APP / "package.json").read_text())["version"] == "0.52.0"
                    run(root, case, control, progress, cleanup)
            except Exception as failure:
                error = failure
            cleanup_result = {key: cleanup[key] if isinstance(cleanup.get(key), bool) else "unavailable"
                              for key in ("portsClosed", "servicesStopped", "workersStopped")}
            cleanup_result["temporaryRootRemoved"] = not root.exists() if root is not None else "unavailable"
            summary = dict(case=case, control=control, elapsedSeconds=round(time.monotonic() - start, 1),
                           cleanup=cleanup_result)
            if error is not None:
                failed = True
                primary, details = progress["_failure"] if "_failure" in progress else (error, failure_details(progress, error))
                expected = {"conflict": "held-after-conflict", "denied": "held-after-denial"}.get(control, EXPECTED.get(case))
                summary.update(details, result="failed", expected=expected,
                               cleanupFailed=primary is not error or bool(cleanup.get("errors")) or
                               any(value is False for value in cleanup_result.values()))
                if "afterFailure" in progress:
                    summary["afterFailure"] = progress["afterFailure"]
                else:
                    summary["afterFailure"] = dict(trace="unavailable", boundary="unavailable")
            else:
                summary.update(progress, result="passed")
            print(json.dumps(summary), flush=True)
            debug_dir = os.environ.get("LOOP_PACKAGED_DEBUG_DIR")
            if error is not None and debug_dir:
                with contextlib.suppress(OSError):
                    (Path(debug_dir) / f"{case}-{control}.log").write_text(json.dumps(summary) + "\n")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
