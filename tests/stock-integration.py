"""Exercise the packaged plugin in a disposable stock BB server, host and project."""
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

from bb_test_instance import (REPO, CLI, APP, NODE, DisposableBB, WaitTimeout, copy_package,
                              fixture_event_prefix, fixture_events as events, until, inventory, stop_on_signals)

WORKER_PROVIDER = "acp-loop-fixture"
WORKER_MODEL = "fixture"
WORKER_REASONING = "medium"
MIXED_PROVIDER = "acp-loop-mixed"
UNKNOWN_PROVIDER = "acp-loop-unknown"

STOCK_EXPECTATIONS = {
    "archive-dispatch": "failed-archive-dispatch",
    "apply-drift": "confirmed-archive-release",
    "close-archive": "owner-closed",
}
TERMINAL_STOCK = ("succeeded", "failed", "cancelled")
STOCK_STATES = ("queued", "running", *TERMINAL_STOCK)


class StockWaitFailure(RuntimeError):
    def __init__(self, category, coverage="unavailable"):
        super().__init__(category)
        self.category = category
        self.coverage = coverage


def linux_coverage(diagnostic):
    """Keep only machine-defined fields from the two known envelopes."""
    if not isinstance(diagnostic, str):
        return "unavailable"
    match = re.search(r"Linux process coverage incomplete: pid=[0-9]+ "
                      r"operation=(cwd|fd-list|fd-link|fd-table) code=([A-Z][A-Z0-9]*|unknown)(?=\s|$|[):,])",
                      diagnostic)
    if match:
        operation, code = match.groups()
        return dict(operation=operation, code=code if code in errno.errorcode.values() else "unknown")
    if ("Cannot scan for detached processes" in diagnostic and
            re.search(r"\bEACCES\b[^\n]*\breadlink ['\"]/proc/[0-9]+/cwd['\"]", diagnostic)):
        return dict(operation="cwd", code="EACCES")
    return "unavailable"


class StockDiagnostics:
    def __init__(self, case):
        self.details = dict(case=case, wait="setup", expected=STOCK_EXPECTATIONS[case])
        self.error = None
        self.cleanup = {}

    def observe(self, phase, report, *, trace="unavailable", successor="unavailable", clearance="unavailable"):
        state = report.get("stockStatus")
        released = report.get("checkoutReleased")
        self.details.update(phase=phase, stockStatus=state if state in STOCK_STATES else "unavailable",
                            checkoutReleased=released if isinstance(released, bool) else "unavailable",
                            trace=trace, successor=successor, clearance=clearance)

    @contextlib.contextmanager
    def capture(self):
        try:
            yield
        except Exception as error:
            self.freeze(error)
            raise

    def freeze(self, error):
        if self.error is not None:
            return
        self.error = error
        coverage = "unavailable"
        if isinstance(error, StockWaitFailure):
            category, coverage = error.category, error.coverage
        elif isinstance(error, (TimeoutError, WaitTimeout, subprocess.TimeoutExpired)):
            category = "timeout"
        elif isinstance(error, AssertionError):
            category = "assertion"
        else:
            category = "command"
        self.failure = dict.fromkeys(("phase", "stockStatus", "checkoutReleased", "trace", "successor", "clearance"),
                                     "unavailable")
        source = "close-command" if self.details["wait"] == "close" else "driver"
        if category == "settlement":
            source = "status" if self.details["wait"] == "held-status" else "parent-report"
        self.failure.update(self.details, category=category, source=source, processCoverage=coverage)

    def summary(self, error, temporary_root_removed):
        cleanup = {key: value if isinstance(value := self.cleanup.get(key), bool) else "unavailable"
                   for key in ("servicesStopped", "portsClosed")}
        cleanup["temporaryRootRemoved"] = temporary_root_removed
        return {**self.failure, "cleanup": cleanup,
                "cleanupFailed": error is not self.error or bool(self.cleanup.get("errors"))
                or any(value is False for value in cleanup.values())}


def stock_trace(root):
    """Distinguish a partial append from a trace that exceeds the read limit."""
    limit = 1024 * 1024
    try:
        with (root / "events.jsonl").open("rb") as trace:
            payload = trace.read(limit + 1)
    except OSError:
        return [], False, False
    rows, complete = fixture_event_prefix(payload[:limit])
    oversized = len(payload) > limit
    return rows, complete and not oversized, oversized


def owned_report(row, parent, handoff):
    return (row.get("action") == "parent-report" and row.get("thread") == parent
            and row.get("handoff") == handoff and row.get("injected") is False)


def stock_remaining(deadline):
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise TimeoutError("Stock wait expired")
    return seconds


def wait_stock_archive(root, history, parent, seed, phases, diagnostics, *,
                       predecessor=None, earlier_attempts=(), timeout=120):
    deadline = time.monotonic() + timeout
    handoff = seed["handoff"]
    dispatch_failure = diagnostics.details["case"] == "archive-dispatch"
    diagnostics.details["wait"] = "archive-dispatch" if dispatch_failure else "archive-release"
    proven = {}

    def read_history(binding, cap=55):
        run, attempt, prior, phase = binding
        rows = history(run, timeout=min(stock_remaining(deadline), cap))
        stock_remaining(deadline)
        observed = rows[0] if rows and isinstance(rows[0], dict) else {}
        args = observed.get("args")
        matches = (observed.get("type") == "run" and observed.get("id") == run
                   and observed.get("originThreadId") == parent and observed.get("resumedFromRunId") == prior
                   and isinstance(args, dict)
                   and args.get("handoff") == handoff and args.get("attempt") == attempt
                   and args.get("entry") == phase.lower() and observed.get("phase") in (None, phase))
        return rows if matches else None

    def bound(binding, *, optional=False):
        if binding not in proven:
            rows = read_history(binding, 2 if optional else 55)
            proven[binding] = rows[0] if rows else None
        return proven[binding]

    while True:
        stock_remaining(deadline)
        trace, complete, oversized = stock_trace(root)
        trace_state = "complete" if complete else "unavailable"
        diagnostics.details["trace"] = trace_state
        error_index = next((index for index, row in enumerate(trace) if row.get("action") == "error"), len(trace))
        before_error = trace[:error_index]
        reports = [row for row in before_error if owned_report(row, parent, handoff)]

        run, attempt = seed["workflowId"], seed["attempt"]
        attempts = set(earlier_attempts)
        chain = [(run, attempt, predecessor, phases[0])]
        stock = bound(chain[0])
        if attempt in attempts or not stock:
            raise StockWaitFailure("lineage")
        attempts.add(attempt)
        for index, phase in enumerate(phases):
            notices = [row for row in reports if row.get("notification") == run]
            local = [row for row in notices if row.get("workflowId") == run and row.get("attempt") == attempt
                     and row.get("phase") == phase]
            observed = local[-1] if local else {"stockStatus": stock.get("status")}
            clearance = next(("cleared" if row["action"] == "cleared" else "gate-error"
                              for row in reversed(before_error) if row.get("runId") == run and row.get("stage") == phase
                              and (row.get("action") == "cleared" or
                                   (row.get("action") == "waiting" and row.get("kind") == "gate-error"))), "unavailable")
            if trace or complete or "phase" not in diagnostics.details:
                diagnostics.observe(phase, observed, trace=trace_state, clearance=clearance)
            blocker = next((row for row in reversed(local) if row.get("settlement") and not row.get("settling")
                            and row.get("stockStatus") in TERMINAL_STOCK and row.get("checkoutReleased") is False), None)
            if phase == "Archive" and complete:
                for row in reversed(local):
                    if dispatch_failure:
                        expected = (row.get("stockStatus") == "failed" and row.get("failedDispatch") is True
                                    and row.get("checkoutReleased") is False and not row.get("settlement"))
                    else:
                        expected = (row.get("stockStatus") == "succeeded" and row.get("disposition") == "confirmed-archive"
                                    and row.get("checkoutReleased") is True)
                    if expected:
                        diagnostics.observe(phase, row, trace=trace_state, clearance=clearance)
                        if error_index < len(trace):
                            raise StockWaitFailure("fixture")
                        if not dispatch_failure:
                            assert sum(event.get("action") == "native-invocation" for event in trace) == 1
                        histories = []
                        for binding in (chain[-1:] if dispatch_failure else chain):
                            rows = read_history(binding)
                            if rows is None:
                                raise StockWaitFailure("lineage")
                            histories.append(rows)
                        return row, histories
            next_phase = phases[index + 1] if index + 1 < len(phases) else None
            candidates = {(candidate, next_attempt) for row in notices
                          if next_phase and row.get("phase") in (None, next_phase)
                          and isinstance(candidate := row.get("workflowId"), str) and candidate != run
                          and isinstance(next_attempt := row.get("attempt"), str) and next_attempt not in attempts}
            if len(candidates) == 1:
                candidate, next_attempt = next(iter(candidates))
                binding = (candidate, next_attempt, run, next_phase)
                try:
                    linked = bound(binding, optional=blocker is not None)
                except (AttributeError, OSError, ValueError, RuntimeError, subprocess.SubprocessError):
                    if blocker is None:
                        raise
                    linked = False
                if linked:
                    chain.append(binding)
                    run, attempt = candidate, next_attempt
                    stock = linked
                    attempts.add(attempt)
                    continue
            if blocker is not None:
                diagnostics.observe(phase, blocker, trace=trace_state, clearance=clearance,
                                    successor="absent" if complete and not candidates else "unavailable")
                raise StockWaitFailure("settlement", linux_coverage(blocker["settlement"]))
            break
        if error_index < len(trace):
            raise StockWaitFailure("fixture")
        if oversized:
            raise StockWaitFailure("trace-oversize")
        time.sleep(min(.3, stock_remaining(deadline)))


def saved_archive_escalation(record):
    latest = record.get("latest") or {}
    run = record.get("workflowId")
    attempt = record["args"]["attempt"]
    call = latest.get("call")
    if (record.get("closed") or not record.get("assessed") or latest.get("phase") != "Archive"
            or latest.get("attempt") != attempt or (latest.get("result") or {}).get("destination") != "escalate"
            or not run or not call or not latest.get("child")):
        return False
    key = latest.get("acceptanceId") or call
    # Loop's latest pointer has no run. Its acceptance supplies the current run.
    accepted = next((entry for entry in record.get("acceptances", [])
                     if not entry.get("superseded") and entry.get("run") == run
                     and entry.get("attempt") == attempt and entry.get("phase") == "Archive"
                     and entry.get("call") == call and entry.get("child") == latest.get("child")
                     and (entry.get("acceptanceId") or entry.get("call")) == key), None)
    return accepted is not None and accepted["result"]["destination"] == "escalate"


def wait_archive_escalation(stored, timeout=120):
    deadline = time.monotonic() + timeout
    while True:
        record, hold = stored(timeout=min(5, stock_remaining(deadline)))
        remaining = stock_remaining(deadline)
        if saved_archive_escalation(record):
            return record, hold
        time.sleep(min(.3, remaining))


def observe_escalation(root, parent, record, diagnostics):
    trace, complete, _ = stock_trace(root)
    latest = next((row for row in reversed(trace) if owned_report(row, parent, record["id"])
                   and row.get("notification") == row.get("workflowId") == record["workflowId"]
                   and row.get("attempt") == record["args"]["attempt"] and row.get("phase") == "Archive"), None)
    diagnostics.details["priorProgress"] = "archive-escalation"
    status = (latest or diagnostics.details).get("stockStatus")
    diagnostics.observe("Archive", dict(stockStatus=status, checkoutReleased=False),
                        trace="complete" if complete else "unavailable")


def failed_archive_dispatch(history):
    archive, *details = history
    assert archive["phase"] == "Archive" and archive["status"] == "failed", archive
    assert "unavailable-fixture-model" in archive["error"] and "not available" in archive["error"]
    assert not any(row["type"] == "call" for row in details)
    return archive


def close_stock_archive(command, key, diagnostics):
    diagnostics.details["wait"] = "close"
    result = command("openspec-loop", "close", key)
    if result.returncode:
        raise StockWaitFailure("command", linux_coverage(result.stderr + "\n" + result.stdout))
    closed = json.loads(result.stdout)
    diagnostics.observe("Archive", closed, trace=diagnostics.details["trace"])
    return closed


def worker_selection(provider=WORKER_PROVIDER):
    return dict(provider=provider, model=WORKER_MODEL, reasoningLevel=WORKER_REASONING)

def rpc(bb, root, method, value=None, context=None):
    if value is None:
        return bb("plugin", "rpc", "call", "openspec-loop", method, context=context)
    path=root/"rpc-input.json"
    path.write_text(json.dumps(value))
    return bb("plugin", "rpc", "call", "openspec-loop", method, "--input-file", str(path), context=context)

def check_execution(call, expected):
    assert dict(provider=call["resolvedProvider"],model=call["resolvedModel"],
                reasoningLevel=call["resolvedReasoningLevel"]) == expected,call

def fixture_package(root, launch_control=False, case=None):
    package = copy_package(root)
    if case in ("verify-only", "verify-fallback"):
        pinned="v"+(package/".node-version").read_text().strip()
        def node(*args):
            return subprocess.check_output([NODE,*args],cwd=package,text=True).strip()
        assert node("--version")==pinned
        assert node("-p",'require("node:child_process").execFileSync("node",["--version"],{encoding:"utf8"}).trim()')==pinned
        assert node("-p",'require.resolve("@get-bb/plugin-sdk")').endswith("/dist/index.js")
        assert node("-e",'const db = new (require("better-sqlite3"))(":memory:"); console.log(db.prepare("SELECT 1 AS ok").get()); db.close()')=="{ ok: 1 }"
        assert tuple(map(int,json.loads((APP/"package.json").read_text())["version"].split(".")))>=(0,52,0)
    if case == "node-free-path":
        stock=package/"src/stock.ts"
        source=stock.read_text()
        anchor='    const response = await fetch(new URL("/api/v1/plugins/workflows/cli", serverUrl), {'
        assert source.count(anchor)==1
        source=source.replace(anchor, '    auditRoute(argv);\n'+anchor)
        start='  let cursor: number | null = 0;'
        end='  return { run, calls };'
        assert source.count(start)==source.count(end)==1
        source=source.replace(start, '  if (complete) auditRoute({ strict: "begin", runId: id });\n'+start)
        source=source.replace(end,
            '  if (complete) auditRoute({ strict: "end", runId: id, callIds: calls.map(call => call.id) });\n'+end)
        stock.write_text('import { appendFileSync } from "node:fs";\n'
            'import { join } from "node:path";\n'
            'const auditRoute = (entry: unknown) => appendFileSync(join(process.env.LOOP_LAUNCH_CONTROL!, "route.jsonl"), JSON.stringify(entry) + "\\n");\n'
            +source)
    if case == "archive-dispatch":
        workflow = package / "src/workflow.ts"
        source = workflow.read_text()
        anchor = "await agent(prompt, options);"
        assert source.count(anchor) == 1
        workflow.write_text(source.replace(anchor,
            '  if (stage === "Archive") options.model = "unavailable-fixture-model";\n' + anchor))
    if launch_control:
        stock=package/"src/stock.ts"
        source=stock.read_text()
        anchor='    async launch(script: string, args: unknown, predecessor: string | null) {'
        ack='      if (envelope.exitCode === 0)'
        assert source.count(anchor)==source.count(ack)==1
        stock.write_text('import { appendFileSync, existsSync, writeFileSync } from "node:fs";\n'
            'import { join } from "node:path";\n'
            'import { setTimeout as delay } from "node:timers/promises";\n' + source.replace(anchor,anchor+'\n'
            '      const control = process.env.LOOP_LAUNCH_CONTROL!;\n'
            '      const controlPath = (file: string) => join(control, file);\n'
            '      appendFileSync(controlPath("dispatch.jsonl"), JSON.stringify({ script, args, predecessor }) + "\\n");\n'
            '      if (existsSync(controlPath("pause-launch"))) {\n'
            '        writeFileSync(controlPath("launch-ready"), "");\n'
            '        while (existsSync(controlPath("pause-launch"))) await delay(50);\n'
            '      }\n'
            '      if (existsSync(controlPath("drop-before"))) throw Error("Fixture stopped before launch");'
            ).replace(ack,
            '      if (existsSync(controlPath("drop-ack"))) {\n'
            '        writeFileSync(controlPath("lost-ack"), JSON.stringify(envelope));\n'
            '        throw Error("Fixture lost launch acknowledgement");\n'
            '      }\n'
            +ack))
    return package

def write_greeting_plan(change, name="Greeting", capability="greeting"):
    (change/"specs"/capability).mkdir(parents=True)
    for file,contents in {".openspec.yaml":"schema: spec-driven","proposal.md":"## Why\nPeople need greetings.\n\n## What Changes\nGreet the user.",
         "design.md":"## Decisions\nUse greeting.txt.","tasks.md":"- [ ] Create greeting.txt",
         "specs/"+capability+"/spec.md":"## ADDED Requirements\n\n### Requirement: "+name+"\nThe application SHALL greet users.\n\n#### Scenario: Read greeting\n- **WHEN** read\n- **THEN** it says Hello"}.items():
        (change/file).write_text(contents+"\n")

def write_worker_skills(workspace):
    for name in ["apply-change","verify-change","update-change"]:
        path=workspace/"fixture-skills"/("openspec-"+name)/"SKILL.md"
        path.parent.mkdir(parents=True)
        path.write_text("---\nname: openspec-"+name+"\ndescription: Fixture skill.\n---\nRecord the evidence word fixture-"+name+".\n")

def resolve_picker_route(root, project_id, projects, primary_host_id, hosts):
    payload = json.dumps(dict(projectId=project_id, projects=projects, primaryHostId=primary_host_id, hosts=hosts))
    output = subprocess.check_output([NODE, "--disable-warning=ExperimentalWarning", "--experimental-strip-types", "-e",
        'import { resolvePickerRoute } from "./src/picker-routing.ts"; const input = JSON.parse(process.argv[1]);'
        'process.stdout.write(JSON.stringify(resolvePickerRoute(input.projectId, input.projects, input.primaryHostId, input.hosts)));', payload],
        cwd=REPO, text=True)
    return json.loads(output)

def raw_bb(env, checkout, *args):
    return subprocess.run([NODE, CLI, *args, "--json"], cwd=checkout, env=env,
                          capture_output=True, text=True, timeout=55)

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
                                                     text=True))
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

def run(root, case, diagnostics=None):
    if diagnostics is None and case in STOCK_EXPECTATIONS:
        diagnostics = StockDiagnostics(case)

    def operation(name):
        if diagnostics is not None:
            diagnostics.details["wait"] = name

    # The stale-release case settles a handoff exactly as close-apply does, then deletes its owner.
    stale = case == "stale-release"
    if stale: case = "close-apply"
    instance = DisposableBB(root, separate_host_data_dir=case == "phase-models-no-primary")
    if diagnostics is not None:
        diagnostics.cleanup = instance.cleanup
    url, env = instance.url, instance.env
    node_free=case=="node-free-path"
    launch_control=case in ("ownership", "retention")
    selection_case=case == "phase-models"
    lifecycle=case=="fresh"
    verify_recovery=case in ("verify-only", "verify-fallback")
    owner_cases=verify_recovery or case in ("archive-dispatch", "apply-drift")
    if launch_control or lifecycle or owner_cases or selection_case or node_free:
        env["LOOP_LAUNCH_CONTROL"]=str(root)
    if case=="retention":
        clock=root/"clock.mjs"
        clock.write_text('import { readFileSync } from "node:fs";\n'
                         'const now=Date.now.bind(Date);\n'
                         'Date.now=()=>{try{return now()+Number(readFileSync(new URL("./clock-offset",import.meta.url)));}'
                         'catch{return now();}};\n')
        env["NODE_OPTIONS"]=(env.get("NODE_OPTIONS","")+" --import="+clock.as_uri()).strip()
    server_env={**env, "BB_SERVER_BIND_HOST":"127.0.0.1", "NODE_ENV":"production",
                "BB_APP_VERSION":json.loads((APP/"package.json").read_text())["version"]}
    server_runtime=NODE
    # Keep the packaged server in the fixture's process group. The CLI launcher can detach it.
    if node_free:
        home=root/"home"
        home.mkdir(exist_ok=True)
        env["HOME"]=str(home)
        server_env["PATH"]="/usr/bin:/bin:/usr/sbin:/sbin"
        for command in ("node", "bb"):
            assert shutil.which(command,path=server_env["PATH"]) is None
        # BB adds the directory of a runtime named node to the server's PATH.
        server_runtime=str(root/"standalone-runtime")
        shutil.copy2(NODE,server_runtime)
        host_bin=root/"host-bin"
        host_bin.mkdir()
        codex=host_bin/"codex"
        codex.write_text("#!/bin/sh\nexec "+shlex.join([NODE,str(REPO/"tests/fixtures/codex-catalog.mjs")])+"\n")
        codex.chmod(0o755)
        env["PATH"]=str(host_bin)+os.pathsep+env["PATH"]
    checkout = instance.checkout
    if node_free:
        subprocess.run(["git","-C",str(checkout),"-c","user.name=Loop Fixture","-c","user.email=fixture@example.invalid",
                        "commit","-qm","Fixture root","--allow-empty"], env=env,check=True)
    instance.server_env, instance.server_runtime = server_env, server_runtime
    bb = instance.bb
    with instance, diagnostics.capture() if diagnostics is not None else contextlib.nullcontext():
        m, project_id, base = instance.machine, instance.project_id, instance.base
        bb("plugin","enable","provider-acp")
        if node_free:
            bb("plugin","enable","provider-codex")
        agent={"id":"loop-fixture","displayName":"Loop fixture","command":NODE,
               "args":[str(REPO/"tests/fixtures/agent.mjs")],"env":{"LOOP_FIXTURE_ROOT":str(root)},
               "nativeReasoning":{"configId":"reasoning","supportedLevels":[WORKER_REASONING],"defaultLevel":WORKER_REASONING},
               "nativeSkillRoots":{"project":["fixture-skills"]}}
        agents=[agent]
        if selection_case or case=="verify-only" or case=="phase-models-no-primary":
            agents.append({**agent,"id":"loop-mixed","displayName":"Loop alternate"})
        if selection_case:
            unknown={**agent,"id":"loop-unknown","displayName":"Loop unknown"}
            del unknown["nativeReasoning"]
            agents.append(unknown)
        bb("plugin","config","provider-acp","set","customAgents",json.dumps(agents))
        if node_free:
            node_free_fixture(instance, root, checkout)
            return
        package=fixture_package(root,launch_control=launch_control or lifecycle or owner_cases or selection_case,case=case)
        bb("plugin","install",str(package),"--yes")
        if case in ("phase-models", "phase-models-no-primary"):
            phase_models_checks(root, bb, env, checkout, url, m, project_id, case)
            if case == "phase-models-no-primary":
                phase_models_browser(root, bb, env, checkout, url, m, project_id)
                return
        root_spec=checkout/"openspec"
        specs=root_spec/"specs"
        for capability in ["arrival", "departure"]:
            directory=specs/capability
            directory.mkdir(parents=True)
            (directory/"spec.md").write_text(
                f"# {capability} Specification\n\n## Purpose\nDescribe the existing {capability} behavior.\n\n"
                f"## Requirements\n\n### Requirement: {capability}\nThe application SHALL record {capability}.\n\n"
                f"#### Scenario: Registered {capability}\n- **WHEN** registered\n- **THEN** a record exists\n")
        baseline=inventory(specs)
        change=root_spec/"changes"/"show-greeting"
        (root_spec/"config.yaml").write_text("schema: spec-driven\n")
        write_greeting_plan(change)
        write_worker_skills(checkout)
        if launch_control:
            args=(bb, base, project_id, m["id"], checkout, root, url)
            if case=="ownership": ownership_fixture(*args)
            else: retention_fixture(*args)
            return
        def save_preference(context, project_id, phase, selection):
            return rpc(bb,root,"savePreferences",dict(projectId=project_id,phases=[phase],selection=selection),context)
        if selection_case or case=="verify-only":
            ready_settings=os.environ.get("LOOP_TEST_SETTINGS_URL") if selection_case else None
            if ready_settings:
                bb("settings","general","onboardingCompletedAt",'"2026-01-01T00:00:00.000Z"')
                Path(ready_settings).write_text(url)
                until(lambda:rpc(bb,root,"readSettings",context=base)["all"].get("Verify")==worker_selection(MIXED_PROVIDER),300)
            else:
                assert rpc(bb,root,"readSettings",context=base)=={"all":{},"projects":{}}
                save_preference(base,None,"Verify",worker_selection(MIXED_PROVIDER))
            assert rpc(bb,root,"readSettings",context=base)["all"]["Verify"]==worker_selection(MIXED_PROVIDER)
        if selection_case:
            def history_page(run_id, context):
                rows=subprocess.check_output([CLI,"workflows","history",run_id,"--limit","10"],
                                             env={**env,**context},cwd=checkout,text=True)
                return [json.loads(row) for row in rows.splitlines()]
            def outcome(*argv, context):
                return subprocess.run([NODE,CLI,*argv,"--json"],cwd=checkout,env={**env,**context},
                                      capture_output=True,text=True,timeout=55)
            unknown=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                       "--provider",UNKNOWN_PROVIDER,"--model",WORKER_MODEL,"--prompt","Ready",context=base)
            unknown_ctx={**base,"BB_THREAD_ID":unknown.get("thread",unknown)["id"]}
            bb("thread","wait",unknown_ctx["BB_THREAD_ID"],"--status","idle","--timeout","30s",context=unknown_ctx)
            literal='export const meta = { name: "test-selection", description: "Test a stock selection" };\n'
            explicit=literal+'return await agent("Ready", '+json.dumps(worker_selection(UNKNOWN_PROVIDER))+');'
            rejected=outcome("workflows","validate","--script",explicit,context=unknown_ctx)
            assert rejected.returncode and "Could not verify reasoning level" in (rejected.stdout+rejected.stderr),rejected
            db_path=root/"instance/plugins/openspec-loop/data.db"
            def saved_handoffs():
                with sqlite3.connect(db_path) as db:
                    return db.execute("SELECT id, body FROM workflow_handoffs ORDER BY id").fetchall()
            assert saved_handoffs()==[]
            rejected=outcome("openspec-loop","start","show-greeting",context=unknown_ctx)
            error=rejected.stdout+rejected.stderr
            assert rejected.returncode and "BB could not verify the reasoning level" in error and "Retry" in error,rejected
            for phase in ["Review","Revise","Apply","Archive"]:
                assert f"supported override for {phase}" in error,error
            assert "supported override for Verify" not in error
            assert saved_handoffs()==[] and fixture_dispatches(root)==[]
            implicit=literal+'return await agent("Ready");'
            probe=bb("workflows","run","--script",implicit,context=unknown_ctx)["runId"]
            probe_rows=until(lambda:(rows if (rows:=history_page(probe,unknown_ctx))[0]["status"]=="succeeded" else None),90)
            check_execution(next(row for row in probe_rows if row["type"]=="call"),worker_selection(UNKNOWN_PROVIDER))
            assert len(bb("workflows","list",context=unknown_ctx))==1
            (root/"close-archive").touch()
            print(json.dumps(dict(case="implicit-only",liveCall=probe,zeroNewReservations=True)))
        if case=="apply-drift":
            (root/"apply-drift").touch()
            (root/"revise-drift-plan").touch()
        elif selection_case or case.startswith("close-"):
            (root/case).touch()
        elif case == "fresh":
            (root/"early-observe").touch()
            (root/"check-assignment-delivery").touch()
        elif case == "content":
            (root/"pause-observe").touch()
        elif verify_recovery:
            (root/"fail-verify").touch()
        elif case!="archive-dispatch":
            (root/"drop-response").touch()
        if lifecycle:
            (root/"pause-first").touch()
        if case in ("fresh","mode"):
            (root/"pause-observe").touch()
        operation("spawn-parent")
        thread=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                  "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","LOOP_FIXTURE_START",context=base)
        parent=thread.get("thread",thread)["id"]
        ctx={**base,"BB_THREAD_ID":parent}
        def prepared():
            errors=[e for e in events(root) if e["action"]=="error"]
            if errors: raise RuntimeError(str(errors[-1]))
            return json.loads((root/"submission.json").read_text())
        operation("submission")
        submission=until(prepared,120)
        assert not submission["submit"] and not (checkout/".bb/workflows").exists()
        workflow=submission["workflowId"]
        operation("workflow-source")
        source=subprocess.check_output([NODE,"--input-type=module","-e",
                'import {workflowSource} from "./src/workflow.ts"; process.stdout.write(workflowSource)'],
                cwd=package,text=True,stderr=subprocess.PIPE,timeout=55)
        def history_for(run_id, timeout=55):
            return instance.history(run_id,ctx,timeout=timeout)
        def calls_for(run_id):
            return [row for row in history_for(run_id) if row["type"]=="call"]
        def parent_event(action, **fields):
            return next((e for e in events(root) if e.get("thread")==parent and e["action"]==action
                         and all(e.get(key)==value for key,value in fields.items())),None)
        def assert_active_after_receipt(receipt):
            run_id=receipt["workflowId"]
            bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
            until(lambda:any(e["action"]=="cleared" and e.get("runId")==run_id and e["stage"]=="Review"
                             for e in events(root)))
            run=history_for(run_id)[0]
            assert run["originThreadId"]==parent and run["status"]=="running" and run["phase"]=="Review",run
            assert receipt["stockStatus"] in ("queued","running"),receipt
            phase=receipt.get("phase")
            assert phase in (None,"Review") and (phase or "phase pending") in receipt["report"],receipt
            assert "BB will wake this thread when this phase finishes" in receipt["report"],receipt
            assert "final archive and release status" in receipt["report"],receipt
            assert receipt["preview"]==f'::workflow-preview{{run="{run_id}"}}',receipt
            assert not parent_event("parent-report",notification=run_id)
        operation("initial-history")
        original=history_for(workflow)[0]
        assert "brief" not in original["args"] and original["sourceHash"]==hashlib.sha256(source.encode()).hexdigest()
        operation("workflow-list")
        runs=bb("workflows","list",context=ctx)
        if selection_case:
            assert {row["id"] for row in runs}=={workflow,probe},runs
            assert fixture_dispatches(root)[0]["script"]==source
            bb("workflows","validate","--script",source,context=ctx)
            def model_calls():
                run_ids=[workflow]
                for event in events(root):
                    if event.get("action")=="advance-receipt":
                        next_id=event.get("receipt",{}).get("workflowId")
                        if next_id and next_id not in run_ids: run_ids.append(next_id)
                rows=[row for run_id in run_ids for row in calls_for(run_id) if row["type"]=="call"]
                seen={row["phase"] for row in rows}
                return rows if {"Review","Apply","Verify","Archive"} <= seen else None
            calls=until(model_calls,120)
            assert [call["phase"] for call in calls]==["Review","Apply","Verify","Archive"]
            for call in calls:
                check_execution(call,worker_selection(MIXED_PROVIDER if call["phase"]=="Verify" else WORKER_PROVIDER))
            second_dir=root/"second-project"
            second_dir.mkdir()
            second=bb("project","create","--name","Second Loop project","--root",str(second_dir),"--machine",m["id"])
            second_id=second.get("project",second)["id"]
            second_ctx={"BB_PROJECT_ID":second_id}
            override=worker_selection(UNKNOWN_PROVIDER)
            assert rpc(bb,root,"readSettings",context=second_ctx)=={"all":{"Verify":worker_selection(MIXED_PROVIDER)},"projects":{}}
            # A project override is saved for the second project only; All projects is unchanged.
            save_preference(second_ctx,second_id,"Verify",override)
            settings=rpc(bb,root,"readSettings",context=second_ctx)
            assert settings=={"all":{"Verify":worker_selection(MIXED_PROVIDER)},"projects":{second_id:{"Verify":override}}},settings
            # The server accepts every project the Scope list offers, personal projects included.
            personal=next(row for row in bb("project","list","--include-personal") if row["kind"]=="personal")
            save_preference(base,personal["id"],"Verify",override)
            settings=rpc(bb,root,"readSettings",context=base)
            assert settings["projects"]=={second_id:{"Verify":override},personal["id"]:{"Verify":override}},settings
            for scope in (second_id,personal["id"],None): save_preference(base,scope,"Verify",None)
            assert rpc(bb,root,"readSettings",context=base)=={"all":{},"projects":{}}
            print(json.dumps(dict(case=case,workflow=workflow,selected={row["phase"]:row["resolvedProvider"] for row in calls})))
            return
        assert [row["id"] for row in runs]==[workflow], runs
        if case=="verify-only":
            assert original["args"]["phaseModels"]["Verify"]==worker_selection(MIXED_PROVIDER)
            save_preference(base,None,"Verify",None)
        if lifecycle:
            receipt=until(lambda:parent_event("parent-receipt",command="start",workflowId=workflow))
            assert_active_after_receipt(receipt)
            dispatch,=fixture_dispatches(root)
            assert dispatch["args"]==original["args"] and dispatch["script"]==source
        if case == "fresh":
            def progress_count(phase):
                rows=bb("thread","log",parent,"--limit","250",context=ctx)
                chat="".join(row["data"]["delta"] for row in rows if row["type"]=="item/agentMessage/delta")
                return chat.count(f"Workflow {workflow} is running ({phase}).")
            bb("thread","tell",parent,"How’s it going?",context=ctx)
            until(lambda:progress_count("Review") == 1)
            bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
            assert history_for(workflow)[0]["status"]=="running"
            assert progress_count("Review") == 1
            bb("thread","tell",parent,"Send ongoing updates in chat while the run is active.",context=ctx)
            until(lambda:progress_count("Review") == 2)
            assert bb("thread","show",parent,context=ctx)["thread"]["status"]=="active"
        if lifecycle:
            (root/"pause-first").unlink()

        def stored(timeout=5):
            database=root/"instance/plugins/openspec-loop/data.db"
            with contextlib.closing(sqlite3.connect(database.as_uri()+"?mode=ro", uri=True, timeout=timeout)) as db:
                record=json.loads(db.execute("SELECT body FROM workflow_handoffs WHERE id=?", (submission["handoff"],)).fetchone()[0])
                hold=db.execute("SELECT handoff,intent FROM workflow_archive_holds WHERE host=? AND root=?",
                                (record["hostId"], str(checkout))).fetchone()
            return record, hold

        if owner_cases:
            def status():
                return bb("openspec-loop","status",submission["handoff"],context=ctx)

            def terminal(phase, stock_state):
                def finished():
                    errors=[e for e in events(root) if e["action"]=="error"]
                    assert not errors,errors[-1]
                    return parent_event("parent-report",phase=phase,stockStatus=stock_state)
                report=until(finished,120)
                assert report["workflowId"]==report["notification"],report
                return report

            def phase_chain(first, expected):
                """Follow acknowledged advances and require one live call per stock run."""
                run_id=first
                runs=[]
                for phase in expected:
                    assert run_id is not None, runs
                    run,call=live_phase(history_for(run_id),phase)
                    if runs:
                        assert run["resumedFromRunId"]==runs[-1][0]["id"],run
                    runs.append((run,call))
                    report=parent_event("parent-report",notification=run_id)
                    assert report,run
                    run_id=report["workflowId"] if report["workflowId"]!=run_id else None
                assert run_id is None,runs
                return runs

            def held_without_dispatch():
                operation("held-status")
                before=stored(),fixture_dispatches(root)
                def held_status():
                    observed=status()
                    assert observed["checkoutReleased"] is False
                    if observed.get("settlement"):
                        if diagnostics is None:
                            raise AssertionError(observed)
                        raise StockWaitFailure("settlement", linux_coverage(observed["settlement"]))
                    return observed
                observed=held_status()
                assert held_status()==observed and (stored(),fixture_dispatches(root))==before
                return before,observed

            def live_phase(history,phase):
                run=history[0]
                call,=(row for row in history if row["type"]=="call")
                assert (run["phase"],call["phase"],call["source"])==(phase,phase,"live"),(run,call)
                return run,call

            def verify_archive(first, expected, observation=None):
                if observation is None:
                    completed=terminal("Archive","succeeded")
                    runs=phase_chain(first,expected)
                else:
                    completed,histories=observation
                    runs=[live_phase(history,phase) for history,phase in zip(histories,expected,strict=True)]
                    assert first==runs[0][0]["id"]
                assert completed["workflowId"]==runs[-1][0]["id"]
                assert all(run["status"]==call["status"]=="succeeded" for run,call in runs),runs
                record,hold=stored()
                assert completed["disposition"]=="confirmed-archive" and completed["checkoutReleased"]
                assert record["closed"] and hold is None and (checkout/"greeting.txt").read_text()=="Hello\n"
                assert not change.exists() and Path(completed["outcome"]["archive"]).is_dir()
                assert record["intent"]["baseline"]==baseline
                assert inventory(specs)==[{k:v for k,v in entry.items() if k!="canonical"}
                                          for entry in record["intent"]["expected"]]
                assert sum(e["action"]=="native-invocation" for e in events(root))==1
                return runs

            if verify_recovery:
                report=terminal("Verify","failed")
                first_runs=phase_chain(workflow,["Review","Apply","Verify"])
                failed_run,failed=first_runs[-1]
                predecessor=failed_run["id"]
                assert failed["status"]=="failed" and failed.get("result") is None
                assert report["providerCause"]=="Fixture Verify provider refused the prompt",report
                until(lambda:bb("thread","show",failed["childThreadId"],context=ctx)["thread"]["archivedAt"])
                saved,settled=held_without_dispatch()
                accepted=saved[0][0]["latest"]
                assert accepted["phase"]=="Apply" and accepted["call"]==first_runs[-2][1]["id"]
                assert accepted["result"]["destination"]=="next"
                assert settled["stockError"]==failed_run["error"] and settled["callError"]==failed["error"]
                strict=settled["recovery"]
                assert strict["kind"]=="verify-only" and strict["apply"]==accepted
                assert strict["checkpoint"]["fingerprint"]==accepted["fingerprint"]
                command=("resume",submission["handoff"])
                assert strict["command"]==f'bb openspec-loop resume {submission["handoff"]} --verify-only --json'
                assert len(saved[1])==3
                if case=="verify-fallback":
                    (checkout/"greeting.txt").write_text("Owner edit after Apply\n")
                    _,changed=held_without_dispatch()
                    assert changed["recovery"]["kind"]=="blocked" and "command" not in changed["recovery"]
                    refused=plugin_route(url,ctx,(*command,"--verify-only"),plugin="openspec-loop")
                    assert refused["exitCode"]==1 and "Checkout differs" in refused["stdout"],refused
                    assert (stored(),fixture_dispatches(root))==saved
                    continued=bb("openspec-loop",*command,context=ctx)
                    expected=["Review","Apply","Verify","Archive"]
                else:
                    continued=bb("openspec-loop",*command,"--verify-only",context=ctx)
                    expected=["Verify","Archive"]
                successor=continued["workflowId"]
                assert successor!=predecessor and continued["attempt"]!=accepted["attempt"]
                runs=verify_archive(successor,expected)
                start=runs[0][0]
                assert start["resumedFromRunId"]==predecessor and start["args"]["prior"]==accepted["result"],start
                if case=="verify-only":
                    assert start["args"]["verifyCheckpoint"]["fingerprint"]==accepted["fingerprint"]
                    assert start["args"]["phaseModels"]==original["args"]["phaseModels"]
                    check_execution(failed,worker_selection(MIXED_PROVIDER))
                    check_execution(runs[0][1],worker_selection(MIXED_PROVIDER))
                else:
                    assert not start["args"].get("verifyCheckpoint"),start
                # BB stamps each history export with the time of the read.
                def persisted(row):
                    return {key:value for key,value in row.items() if key!="exportedAt"}
                assert persisted(history_for(predecessor)[0])==persisted(failed_run)
                assert [persisted(row) for row in calls_for(predecessor)]==[persisted(failed)]
                assert len(fixture_dispatches(root))==3+len(expected)
                write_greeting_plan(root_spec/"changes"/"reuse-checkout","Reuse greeting","reuse")
                (root/"block-reuse").touch()
                reused=bb("openspec-loop","start","reuse-checkout",context=ctx)
                assert reused["workflowId"] and reused["handoff"]!=submission["handoff"]
                print(json.dumps(dict(case=case,phases=expected,failedCallPreserved=True,checkoutReused=True)))
                return

            if case=="apply-drift":
                operation("initial-apply")
                def initial_apply():
                    trace, complete, oversized = stock_trace(root)
                    diagnostics.details["trace"] = "complete" if complete else "unavailable"
                    result = None
                    for row in trace:
                        if row.get("action") == "error":
                            raise StockWaitFailure("fixture")
                        if not owned_report(row, parent, submission["handoff"]):
                            continue
                        if (row.get("notification") == row.get("workflowId") == workflow
                                and row.get("attempt") == submission["attempt"] and row.get("phase") == "Review"):
                            diagnostics.observe("Review", row, trace=diagnostics.details["trace"])
                        if (row.get("phase") == "Apply" and row.get("stockStatus") == "succeeded"
                                and row.get("notification") == row.get("workflowId")):
                            result = result or row
                    if oversized:
                        raise StockWaitFailure("trace-oversize")
                    return result if complete else None
                report=until(initial_apply,120)
                runs=phase_chain(workflow,["Review","Apply"])
                diagnostics.observe("Apply", report, trace="complete")
                saved,observed=held_without_dispatch()
                operation("apply-decision")
                record=saved[0][0]
                decision=observed["decision"]
                applied=runs[-1][0]
                assert applied["id"]==report["workflowId"]==record["workflowId"]==observed["workflowId"]
                assert applied["args"]["attempt"]==report["attempt"]==record["args"]["attempt"]==observed["attempt"]
                assert applied["args"]["handoff"]==report["handoff"]==record["id"]==observed["handoff"]==submission["handoff"]
                assert applied["originThreadId"]==parent
                assert report["decision"]==decision and decision["planRevision"] and decision["evidence"]==observed["stopReason"]["evidence"]
                assert "answer" not in decision and observed["stopReason"]["kind"]=="revision",observed
                assert record["latest"]["result"]["destination"]=="next" and record["latest"]["stop"]
                assert record["latest"]["call"]==runs[-1][1]["id"] and len(saved[1])==2
                assert (change/"tasks.md").read_text()=="- [ ] Create greeting.txt\n"
                assert not (checkout/"greeting.txt").exists()
                operation("resume-before-answer")
                refused=plugin_route(url,ctx,["resume",submission["handoff"]],plugin="openspec-loop")
                assert refused["exitCode"]==1 and decision["id"] in refused["stdout"],refused
                assert (stored(),fixture_dispatches(root))==saved
                answer="Keep the greeting contract and revise the implementation plan."
                operation("answer")
                bb("openspec-loop","answer",submission["handoff"],observed["attempt"],decision["id"],
                   "--answer",answer,context=ctx)
                assert fixture_dispatches(root)==saved[1]
                operation("resume")
                resumed=bb("openspec-loop","resume",submission["handoff"],context=ctx)
                assert resumed["handoff"]==submission["handoff"]
                expected=["Revise","Review","Apply","Verify","Archive"]
                observation=wait_stock_archive(root,history_for,parent,resumed,expected,diagnostics,
                    predecessor=applied["id"], earlier_attempts=[run["args"]["attempt"] for run,_ in runs])
                successor=verify_archive(resumed["workflowId"],expected,observation)
                assert successor[0][0]["resumedFromRunId"]==runs[-1][0]["id"]
                record,_=stored()
                assert record["reviewedDecision"]==record["revisedDecision"]==decision["id"],record
                assert status()["decision"]["answer"]==answer
                print(json.dumps(dict(case=case,phases=["Review","Apply",*expected],explicitAnswer=True)))
                return

            report,histories=wait_stock_archive(root,history_for,parent,submission,["Review","Apply","Verify","Archive"],diagnostics)
            operation("dispatch-history")
            archive=failed_archive_dispatch(histories[0])
            assert archive["id"]==report["workflowId"]
            saved,observed=held_without_dispatch()
            operation("dispatch-controls")
            record,hold=saved[0]
            verify_run=archive["resumedFromRunId"]
            verify,=calls_for(verify_run)
            assert verify["phase"]=="Verify" and verify["status"]=="succeeded"
            assert record["latest"]["phase"]=="Verify" and record["latest"]["call"]==verify["id"]
            assert record["latest"]["result"]["destination"]=="next"
            for value in (report,observed):
                assert value["failedDispatch"] is True and value.get("runResult") is None,value
                assert value["disposition"]=="pending" and value["checkoutReleased"] is False,value
                assert value["stockError"]==archive["error"] and not value.get("callId"),value
            assert hold is None and not record.get("closed") and not record.get("intent") and not record.get("outcome")
            assert change.is_dir() and inventory(specs)==baseline and len(saved[1])==4
            assert not any(e.get("stage")=="Archive" or e["action"]=="native-invocation" for e in events(root))
            print(json.dumps(dict(case=case,noArchiveWorker=True,checkoutReleased=False)))
            return

        if case.startswith("close-"):
            phase="Apply" if case=="close-apply" else "Archive"
            if phase=="Apply":
                until(lambda:stored()[0].get("decision"),120)
                record, hold=stored()
            else:
                operation("archive-escalation")
                record, hold=wait_archive_escalation(stored)
                observe_escalation(root, parent, record, diagnostics)
            assert hold is None and not record.get("intent")
            if phase=="Archive":
                operation("native-archive")
                subprocess.run(["openspec","archive","show-greeting","--yes","--json"],env=env,cwd=checkout,check=True,capture_output=True)
                assert not change.exists()
            else:
                assert record["decision"]["question"]=="Which authentication method?"
                assert "answer" not in record["decision"] and (checkout/"partial.txt").exists()
            write_greeting_plan(root_spec/"changes"/"next-change","Next greeting","next")
            before=inventory(checkout)
            if stale:
                other=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                         "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","Ready",context=base)
                other_id=other.get("thread",other)["id"]
                bb("thread","wait",other_id,"--status","idle","--timeout","30s",context=base)
                other_ctx={**base,"BB_THREAD_ID":other_id}
                def cli(*argv, context):
                    return subprocess.run([CLI,*argv,"--json"],cwd=checkout,env={**env,**context},
                                          capture_output=True,text=True,timeout=120)
                # While the owner exists and Workflows knows the run, the claim holds.
                refused=cli("openspec-loop","start","next-change",context=other_ctx)
                assert refused.returncode and "is claimed by" in refused.stdout+refused.stderr,refused
                assert stored()[0].get("closed") is None
                # A second run of the same owner stays non-terminal: its worker holds its turn open.
                (root/"hold-worker").touch()
                held_script='export const meta = { name: "held-run", description: "Hold a worker" };\n'+\
                    'return await agent("LOOP_FIXTURE_HOLD");'
                held=bb("workflows","run","--script",held_script,context=ctx)["runId"]
                held_rows=until(lambda:(rows if (rows:=history_for(held)) and any(r["type"]=="call" for r in rows) else None),90)
                bb("thread","delete",parent,"--yes","--confirm-child-threads",context=base)
                # Deleting the owner ends the non-terminal run at once (stock records cancelled or failed) and it stays terminal, so it dispatches nothing more.
                def held_state():
                    out=cli("workflows","history",held,"--limit","100",context=other_ctx)
                    rows=[json.loads(line) for line in out.stdout.splitlines()] if out.returncode==0 else []
                    return rows[0]["status"],[r.get("status") for r in rows if r["type"]=="call"]
                until(lambda:held_state()[0] in ("cancelled","failed"),120)
                settled=held_state()
                time.sleep(10)
                assert held_state()==settled and settled[0] in ("cancelled","failed") and "running" not in settled[1],settled
                (root/"hold-worker").unlink()
                # Finished runs outlive their deleted owner. A non-terminal run is ended with it (checked above).
                # Workflows answers an unknown run with the exact envelope Loop pins for expiry.
                missing="wfr_00000000-0000-4000-8000-000000000000"
                gone=cli("workflows","history",missing,context=other_ctx)
                assert gone.returncode and json.loads(gone.stdout)["error"]==dict(
                    code="command_failed",message="bb workflows failed: Unknown workflow run "+missing),gone
                new=bb("openspec-loop","start","next-change",context=other_ctx)
                assert new["workflowId"] and new["handoff"]!=submission["handoff"],new
                step,=new["automaticSteps"]
                assert step["kind"]=="stale-release" and step["released"]==submission["handoff"],step
                saved,hold=stored()
                assert saved["closed"] is True and saved["staleRelease"]["by"]==other_id and hold is None,saved
                assert "ownerClosure" not in saved and saved["latest"]==record["latest"]
                assert inventory(checkout)==before
                print(json.dumps(dict(case="stale-release",released=step["released"],reason=step["reason"])))
                return
            key=workflow if phase=="Archive" else submission["handoff"]
            closing=int(time.time()*1000)
            if phase=="Archive":
                observe_escalation(root, parent, record, diagnostics)
                def close_command(*argv):
                    return raw_bb({**env,**ctx},checkout,*argv)
                status=close_stock_archive(close_command,key,diagnostics)
            else:
                status=bb("openspec-loop","close",key,context=ctx)
            closed=int(time.time()*1000)
            assert status["disposition"]=="owner-closed" and status["stockStatus"]=="succeeded", status
            assert status["checkoutReleased"] is True
            assert status["phase"]==phase and status["runPhase"]==phase
            assert record["latest"]["result"]["destination"]=="escalate"
            saved,hold=stored()
            assert closing<=saved["closedAt"]<=closed,(closing,saved["closedAt"],closed)
            assert saved=={**record,"closed":True,"closedAt":saved["closedAt"],"ownerClosure":status["ownerClosure"]} and hold is None
            assert inventory(checkout)==before
            if phase=="Archive":
                operation("close-controls")
            new=bb("openspec-loop","start","next-change",context=ctx)
            assert new["workflowId"] and new["handoff"]!=submission["handoff"]
            for command in ["status","close","resume"]:
                for key in [workflow,submission["handoff"]]:
                    assert bb("openspec-loop",command,key,context=ctx)==status
            assert inventory(checkout)==before
            print(json.dumps(dict(case=case, disposition=status["disposition"], phase=phase, stock=status["stockStatus"])))
            return

        until(lambda:any(e["action"]=="live-archive" for e in events(root)),120)
        record, hold=stored()
        intent=record["intent"]
        assert intent["baseline"]==baseline
        assert inventory(specs)==[{k:v for k,v in entry.items() if k!="canonical"} for entry in intent["expected"]]
        assert not change.exists() and Path(intent["destination"]).is_dir()
        def live_count():
            return sum(e["action"]=="native-invocation" for e in events(root))
        def run_ids():
            return {row["id"] for row in bb("workflows","list",context=ctx)}
        runs_before_reconcile=run_ids()
        native,=(e for e in events(root) if e["action"]=="native-invocation")
        assert native["pid"]==record["nativePid"],(native,record)
        assert hold==(submission["handoff"],intent["id"]) and not record.get("outcome")
        if case == "fresh":
            pending=bb("openspec-loop","resume",submission["handoff"],context=ctx)
            assert pending.get("settlement") and not pending.get("outcome"), pending
            assert pending["checkoutReleased"] is False
            assert pending==bb("openspec-loop","status",submission["handoff"],context=ctx)
            assert stored()==(record,hold) and run_ids()==runs_before_reconcile and live_count()==1
            (root/"pause-observe").unlink()
        if case=="mode":
            (root/"drop-response").unlink()
        if case in ("content","mode"):
            file=specs/"arrival/spec.md"
            expected=next(e for e in baseline if e["path"]=="arrival/spec.md")[case]
            if case=="content":
                file.write_text("Owner edit after the move\n")
                actual=hashlib.sha256(file.read_bytes()).hexdigest()
            else:
                file.chmod(file.stat().st_mode ^ 0o100)
                expected=format(expected,"o")
                actual=format(file.stat().st_mode,"o")
            changed=inventory(root_spec)
            (root/"pause-observe").unlink()
            report=until(lambda:parent_event("parent-report",disposition="inspection"))
            reason=f"{file} expected {case} {expected}, observed {actual}"
            assert report["disposition"]=="inspection" and report["inspectionReason"]==reason,report
            assert report["stockStatus"]=="succeeded" and not report.get("outcome"),report
            assert report["checkoutReleased"] is False and report["inspection"]["differences"]==[reason]
            if case=="content":
                observation=next(e["outcome"] for e in events(root) if e["action"]=="observation")
                assert observation["observed"] is True,observation
                assert any("native OpenSpec Archive" in process for process in report["processes"]),report
            def inspect():
                state=bb("openspec-loop","resume",submission["handoff"],context=ctx)
                assert not state["submit"]
                if state.get("inspection",{}).get("observation"): return state
            for _ in range(2):
                state=until(inspect)
                assert state["disposition"]=="inspection" and state["inspectionReason"]==reason, state
                assert state["inspection"]["differences"]==[reason] and not state.get("outcome")
                assert state["checkoutReleased"] is False
                assert state==bb("openspec-loop","status",submission["handoff"],context=ctx)
                current, held=stored()
                assert not current.get("closed") and held==hold and inventory(root_spec)==changed
                assert run_ids()==runs_before_reconcile and live_count()==1
            assert_checkout_held(bb,ctx)
            print(json.dumps(dict(case=case, disposition=state["disposition"], reason=reason, live=1, held=True)))
            return
        def reported():
            errors=[e for e in events(root) if e["action"]=="error"]
            if errors: raise RuntimeError(str(errors[-1]))
            return parent_event("parent-report",disposition="confirmed-archive")
        report=until(reported,120)
        assert report["disposition"]=="confirmed-archive" and report["stockStatus"]=="succeeded",report
        assert report["checkoutReleased"] is True
        result=report["outcome"]
        record, hold=stored()
        assert hold is None and record["outcome"]==result and record["closed"]
        assert run_ids()==runs_before_reconcile and live_count()==1
        assert result["archive"]==intent["destination"] and result["checks"]==intent["checks"] and result["checks"]
        assert inventory(specs)==[{k:v for k,v in entry.items() if k!="canonical"} for entry in intent["expected"]] and result["differences"]==[]
        # Replay the exact notice as a duplicate delivery.
        bb("thread","tell",parent,report["notice"],context=ctx)
        until(lambda:sum(e==report for e in events(root))==2)
        assert run_ids()==runs_before_reconcile and live_count()==1
        loop_runs=[workflow]
        for event in events(root):
            if event.get("action")=="advance-receipt":
                next_id=event.get("receipt",{}).get("workflowId")
                if next_id and next_id not in loop_runs: loop_runs.append(next_id)
        if case=="fresh":
            terminal=parent_resume_report(bb,ctx,root,submission["handoff"])
            assert terminal["workflowId"] in loop_runs and terminal["stockStatus"]=="succeeded",terminal
            assert terminal["disposition"]=="confirmed-archive" and terminal["checkoutReleased"],terminal
            assert terminal["outcome"]==result and run_ids()==runs_before_reconcile and live_count()==1
        calls=[call for run_id in loop_runs for call in calls_for(run_id)]
        assert [c["phase"] for c in calls]==["Review","Apply","Verify","Archive"]
        assert len({c["childThreadId"] for c in calls})==4
        for phase in ["Apply","Verify"]:
            call=next(c for c in calls if c["phase"]==phase)
            worker=[e for e in events(root) if e.get("thread")==call["childThreadId"]]
            assert [e["action"] for e in worker][:2]==["cleared","opened"]
            saved=next(a for a in stored()[0]["acceptances"] if a["call"]==call["id"])
            assert saved["result"]["destination"]=="next",saved
            assert saved["result"]["reason"].endswith("fixture-"+phase.lower()+"-change"),saved
        assert result["kind"]=="success" and (checkout/"greeting.txt").read_text()=="Hello\n"
        assert bb("openspec-loop","status",submission["handoff"],context=ctx)["outcome"]==result
        assert live_count()==1
        archive_call=calls[-1]
        assert archive_call["phase"]=="Archive" and archive_call["source"]=="live"
        trace=events(root)
        archive_events=[e for e in trace if e.get("thread")==archive_call["childThreadId"] and e["action"]!="waiting"]
        actions=[e["action"] for e in archive_events]
        if case=="fresh":
            checked=[(e["stage"], e["thread"]) for e in trace
                     if e["action"]=="assignment-checked" and e["runId"] in loop_runs]
            assert checked==[(c["phase"], c["childThreadId"]) for c in calls[:-1]], checked
            assert actions==["cleared","early-observe","helper-launch","live-archive","observation"], actions
            action=archive_events[0]["nextAction"]
            assert action["kind"]=="run-helper" and archive_events[1]["nextAction"]==action
            assert "requires a recorded archive intent" in archive_events[1]["reason"]
            assert trace.index(archive_events[1]) < next(i for i,e in enumerate(trace) if e["action"]=="native-invocation")
            observation=archive_events[-1]["outcome"]
            assert observation["accepted"] is True and observation["observed"] is True,observation
            assert not any(e["action"]=="result-correction" for e in archive_events)
        else:
            assert actions==["cleared","helper-launch","live-archive"], actions
        if case=="fresh":
            # Supply the model through args so stock resolves it at dispatch.
            script = """export const meta = { name: "dispatch-rejection", description: "Check an unavailable worker model" };
phase("Review");
return await agent("Review", args.selection);"""
            missing_model = "unavailable-fixture-model"
            args = dict(selection=dict(provider=WORKER_PROVIDER, model=missing_model, reasoningLevel=WORKER_REASONING,
                                       title="Rejected fixture worker"))
            assert bb("workflows","validate","--script",script,context=ctx)["valid"]
            rejected_run=bb("workflows","run","--script",script,"--args",json.dumps(args),context=ctx)["runId"]
            until(lambda: bb("workflows","status",rejected_run,context=ctx)["status"]=="failed")
            until(lambda:parent_event("parent-unmatched",notification=rejected_run))
            run_row,page=history_for(rejected_run)
            assert run_row["type"]=="run" and run_row["status"]=="failed" and run_row["phase"]=="Review"
            assert missing_model in run_row["error"] and "not available" in run_row["error"]
            assert page["type"]=="page" and page["totalCalls"]==0
            threads=bb("thread","list","--project",project_id,"--include-hidden","--include-archived",context=ctx)
            assert all(thread["title"]!="Rejected fixture worker" for thread in threads)
        print(json.dumps(dict(case=case, disposition="confirmed-archive", archive=result["archive"], checks=result["checks"],
                              live=1, held=False, archiveDistribution=native["distribution"], nativePid=native["pid"])))
        write_greeting_plan(root_spec/"changes"/"reuse-checkout","Reuse greeting","reuse")
        (root/"block-reuse").touch()
        reused=bb("openspec-loop","start","reuse-checkout",context=ctx)
        assert reused["workflowId"] and reused["handoff"]!=submission["handoff"]
        def missing_skill():
            return bb("openspec-loop","status",reused["handoff"],context=ctx).get("latest")
        rejected=until(missing_skill)
        assert rejected["phase"]=="Review" and rejected["result"]["destination"]=="escalate",rejected
        assert "Reuse fixture blocked Review" in rejected["result"]["reason"]
def fixture_parent(bb, base, project, machine, directory):
    thread=bb("thread","spawn","--project",project,"--environment",str(directory),"--machine",machine,
              "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","Ready",context=base)
    owner=thread.get("thread",thread)["id"]
    ctx={**base,"BB_THREAD_ID":owner}
    bb("thread","wait",owner,"--status","idle","--timeout","30s",context=ctx)
    return ctx,bb("thread","show",owner,context=base)["environment"]["id"]

def parent_resume_report(bb, ctx, root, handoff):
    parent=ctx["BB_THREAD_ID"]
    bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
    bb("thread","tell",parent,"LOOP_FIXTURE_RESUME",context=ctx)
    until(lambda:any(e.get("thread")==parent and e["action"]=="parent-launch-outcome" and e["handoff"]==handoff
                     for e in events(root)))
    bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
    output=bb("thread","output",parent,context=ctx)["output"]
    assert "::workflow-preview" not in output and "BB will wake this thread" not in output,output
    return json.loads(output)

def assert_checkout_held(bb,context):
    try: bb("openspec-loop","start","other-change",context=context)
    except RuntimeError as error: assert "owning parent" in str(error),error
    else: raise AssertionError("Unsettled checkout was released")

def fixture_record(root, handoff):
    path=root/"instance/plugins/openspec-loop/data.db"
    with contextlib.closing(sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)) as db:
        return json.loads(db.execute("SELECT body FROM workflow_handoffs WHERE id=?", (handoff,)).fetchone()[0])

def fixture_dispatches(root):
    path=root/"dispatch.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

def plugin_route(url, ctx, argv, plugin="workflows"):
    request=Request(url+"/api/v1/plugins/"+plugin+"/cli",data=json.dumps({
        "argv":[*argv,"--json"],"projectId":ctx["BB_PROJECT_ID"],"threadId":ctx["BB_THREAD_ID"],
    }).encode(),headers={"Content-Type":"application/json"})
    with urlopen(request,timeout=55) as response:
        return json.load(response)

def stock_launch(url, ctx, source, args):
    response=plugin_route(url,ctx,["run","--script",source,"--args",json.dumps(args)])
    assert response["exitCode"]==0, response
    return json.loads(response["stdout"])["runId"]

def stock_status(bb, ctx, run_id):
    return bb("workflows","status",run_id,context=ctx)

def node_free_fixture(instance, root, workspace):
    bb=instance.bb
    package=fixture_package(root,case="node-free-path")
    bb("plugin","install",str(package),"--yes")
    (workspace/"openspec/changes").mkdir(parents=True)
    (workspace/"openspec/specs").mkdir()
    (workspace/"openspec/config.yaml").write_text("schema: spec-driven\n")
    write_worker_skills(workspace)
    (root/"pause-first").touch()
    write_greeting_plan(workspace/"openspec/changes/show-greeting")
    source=subprocess.check_output([NODE,"--input-type=module","-e",
        'import {workflowSource} from "./src/workflow.ts"; process.stdout.write(workflowSource)'],
        cwd=package,text=True)
    ctx,_=fixture_parent(bb,instance.base,instance.project_id,instance.machine["id"],workspace)
    submission=bb("openspec-loop","start","show-greeting",context=ctx)
    run_id=submission["workflowId"]
    assert run_id and not submission["submit"], submission
    def route_audit():
        return [json.loads(line) for line in (root/"route.jsonl").read_text().splitlines()]
    def validations():
        return [row for row in route_audit() if isinstance(row,list) and row[0]=="validate"]
    first, selection=validations()
    assert first==["validate","--script",source,"--json"]
    assert len(selection)==4 and selection[:2]==["validate","--script"] and selection[3]=="--json"
    assert "loop-selection-check" in selection[2]
    assert all(json.dumps(value) in selection[2] for value in worker_selection().values())
    def active_worker():
        trace=events(root)
        errors=[event for event in trace if event["action"]=="error"]
        assert not errors, errors
        return any(event["action"]=="cleared" and event["stage"]=="Review" and event["runId"]==run_id
                   for event in trace)
    until(active_worker,240)
    active,call,page=instance.history(run_id,ctx)
    assert active["id"]==run_id and active["status"]==call["status"]=="running"
    assert call["phase"]=="Review" and call["source"]=="live" and call["childThreadId"]
    assert page["totalCalls"]==1 and page["nextCursor"] is None
    stopped=bb("openspec-loop","stop",submission["handoff"],context=ctx)
    assert stopped["stopped"] is True, stopped
    assert [row for row in route_audit() if isinstance(row,list) and row[:2]==["stop",run_id]]==[
        ["stop",run_id,"--json"]]
    def terminal_run():
        status=stock_status(bb,ctx,run_id)
        return status if status["status"]=="cancelled" else None
    terminal=until(terminal_run)
    (root/"pause-first").unlink()
    _,settled,_=instance.history(run_id,ctx)
    assert settled["id"]==call["id"]
    offset=len(route_audit())
    status=bb("openspec-loop","status",submission["handoff"],context=ctx)
    assert (status["workflowId"],status["stockStatus"])==(run_id,terminal["status"]),status
    assert validations()==[first,selection]
    audit=route_audit()[offset:]
    begin={"strict":"begin","runId":run_id}
    end={"strict":"end","runId":run_id,"callIds":[call["id"]]}
    assert [row for row in audit if isinstance(row,dict)]==[begin,end],audit
    strict_requests=audit[audit.index(begin)+1:audit.index(end)]
    assert strict_requests==[["history",run_id,"--cursor","0","--limit","10","--json"]]
    print(json.dumps(dict(case="node-free-path",stockStatus=status["stockStatus"],calls=1)))


def ownership_fixture(bb, base, project, machine, checkout, root, url):
    ctx, original=fixture_parent(bb,base,project,machine,checkout)
    other=root/"other"
    other.mkdir()
    other_ctx, moved=fixture_parent(bb,base,project,machine,other)
    assert original!=moved
    def move(to):
        # Apply the same committed thread environment change inside this disposable BB fixture.
        with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
            changed=db.execute("UPDATE threads SET environment_id=? WHERE id=?", (to,ctx["BB_THREAD_ID"]))
            assert changed.rowcount==1
            db.commit()
        assert bb("thread","show",ctx["BB_THREAD_ID"],context=ctx)["environment"]["id"]==to
    def paused_action(argv, drop=False):
        pause=root/"pause-launch"
        ready=root/"launch-ready"
        ready.unlink(missing_ok=True)
        pause.touch()
        if drop: (root/"drop-ack").touch()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(bb,"openspec-loop",*argv,context=ctx)
            try:
                until(lambda: ready.exists() or future.done())
                if not ready.exists():
                    raise AssertionError(f"Action completed before the launch pause: {future.result()}")
                move(moved)
            finally: pause.unlink(missing_ok=True)
            result=future.result(timeout=55)
        (root/"drop-ack").unlink(missing_ok=True)
        return result

    alias=root/"checkout-alias"
    alias.symlink_to(checkout, target_is_directory=True)
    start=["start","show-greeting","--checkout",str(checkout)]
    alias_start=[*start[:-1],str(alias)]
    denied=paused_action(start)
    assert not denied.get("workflowId") and original in denied["submissionDiagnostic"] and moved in denied["submissionDiagnostic"], denied
    assert bb("openspec-loop",*start,context=ctx)["handoff"]==denied["handoff"]
    assert len(fixture_dispatches(root))==1
    wrong,=bb("workflows","list",context=ctx)
    assert wrong["environmentId"]==moved
    until(lambda:any(e.get("runId")==wrong["id"] and e["action"]=="waiting" for e in events(root)))
    assert not any(e.get("runId")==wrong["id"] and e["action"]=="cleared" for e in events(root))
    abandoned=bb("openspec-loop","close",denied["handoff"],"--abandon-unbound",denied["attempt"],context=ctx)
    assert abandoned["disposition"]=="owner-closed" and "outcome unknown" in abandoned["ownerClosure"]["reason"]
    bb("workflows","stop",wrong["id"],context=other_ctx)
    move(original)

    def stop_after_clearance(run_id):
        until(lambda:any(e.get("runId")==run_id and e["action"]=="cleared" for e in events(root)))
        bb("workflows","stop",run_id,context=ctx)
        (root/"pause-first").unlink()
        child=next(e["thread"] for e in events(root) if e.get("runId")==run_id and e["action"]=="cleared")
        bb("thread","wait",child,"--status","idle","--timeout","30s",context=ctx)
    (root/"pause-first").touch()
    bound=bb("openspec-loop",*start,context=ctx)
    assert bound.get("workflowId") and bound["handoff"]!=denied["handoff"]
    replay=bb("openspec-loop",*alias_start,context=ctx)
    assert all(replay[key]==bound[key] for key in ["handoff","attempt","workflowId"]), replay
    assert fixture_record(root,bound["handoff"])["request"]["checkout"]==str(checkout)
    stop_after_clearance(bound["workflowId"])
    decision={"id":"saved-decision","question":"What evidence should resume carry?",
              "evidence":"Recorded independently","consequence":"Carry the exact owner answer","planRevision":False}
    # Seed a saved unanswered decision after settlement, then use the installed owner answer command.
    with contextlib.closing(sqlite3.connect(root/"instance/plugins/openspec-loop/data.db",timeout=10)) as db:
        db.execute("UPDATE workflow_handoffs SET body=json_set(body,'$.decision',json(?)) WHERE id=?",
                   (json.dumps(decision),bound["handoff"]))
        db.commit()
    answer=chr(34)*35000
    answered=plugin_route(url,ctx,["answer",bound["handoff"],bound["attempt"],decision["id"],
                                  "--answer",answer], "openspec-loop")
    assert answered["exitCode"]==0 and json.loads(answered["stdout"])["accepted"]
    before=fixture_record(root,bound["handoff"])
    assert before["answers"][-1]["answer"]==answer
    assert bb("openspec-loop",*start,context=ctx)["workflowId"]==before["workflowId"]
    assert len(fixture_dispatches(root))==2
    resume=["resume",bound["handoff"]]
    restored=paused_action(resume)
    expected_rejection="bb workflows failed: Cannot resume workflow run "+bound["workflowId"]+" from a different environment or folder"
    assert restored.get("workflowId")==bound["workflowId"] and restored.get("rejectedResume",{}).get("diagnostic")==expected_rejection, \
        {key:restored.get(key) for key in ("workflowId","rejectedResume","submissionDiagnostic")}
    restored_record=fixture_record(root,bound["handoff"])
    assert restored_record=={**before,"rejectedResume":restored["rejectedResume"]}
    assert len(bb("workflows","list",context=ctx))==2
    move(original)
    (root/"pause-first").touch()
    resumed=bb("openspec-loop",*resume,context=ctx)
    assert resumed.get("workflowId") and resumed["workflowId"]!=bound["workflowId"],resumed
    stop_after_clearance(resumed["workflowId"])
    payload=fixture_dispatches(root)[-1]
    wire=plugin_route(url,ctx,["history",resumed["workflowId"],"--cursor","0","--limit","10"])
    run=json.loads(wire["stdout"].splitlines()[0])
    assert run["args"]==payload["args"] and run["args"]["answers"][-1]["answer"]==answer
    assert run["resumedFromRunId"]==bound["workflowId"]
    lost=paused_action(resume,drop=True)
    assert not lost.get("workflowId") and "retention coverage" in lost["submissionBlocker"],lost
    assert "different environment or folder" in (root/"lost-ack").read_text()
    assert fixture_record(root,bound["handoff"])["predecessor"]==resumed["workflowId"]
    assert len(bb("workflows","list",context=ctx))==3
    assert len(fixture_dispatches(root))==5
    print(json.dumps(dict(case="ownership", wrongEnvironmentDenied=True, restoredResume=True, aliasReplay=True,
                          largeResumeBound=True, lostRejectionPending=True)))

def retention_fixture(bb, base, project, machine, checkout, root, url):
    ctx,_=fixture_parent(bb,base,project,machine,checkout)
    filler='export const meta = {name:"filler",description:"Retention fixture"}; return "ok";'
    old=stock_launch(url,ctx,filler,{})
    until(lambda:stock_status(bb,ctx,old)["status"]=="succeeded")
    bb("plugin","config","workflows","set","retentionDays","1")
    start=["start","show-greeting"]
    (root/"drop-before").touch()
    crashed=bb("openspec-loop",*start,context=ctx)
    (root/"drop-before").unlink()
    assert crashed.get("submissionBlocker") and not crashed.get("workflowId")
    (root/"owner").write_text(ctx["BB_THREAD_ID"])
    (root/"submission.json").write_text(json.dumps(crashed))
    try:
        blocked=parent_resume_report(bb,ctx,root,crashed["handoff"])
    finally:
        (root/"owner").unlink()
        (root/"submission.json").unlink()
    assert blocked["handoff"]==crashed["handoff"] and not blocked.get("workflowId"),blocked
    assert blocked["submissionBlocker"]==crashed["submissionBlocker"],blocked
    assert blocked["submissionDiagnostic"]==crashed["submissionDiagnostic"],blocked
    assert len(bb("workflows","list",context=ctx))==1
    assert bb("openspec-loop",*start,context=ctx)["handoff"]==crashed["handoff"]
    assert len(fixture_dispatches(root))==1
    bb("openspec-loop","close",crashed["handoff"],"--abandon-unbound",crashed["attempt"],context=ctx)
    (root/"drop-ack").touch()
    pending=bb("openspec-loop",*start,context=ctx)
    (root/"drop-ack").unlink()
    ack=json.loads((root/"lost-ack").read_text())
    first=json.loads(ack["stdout"])["runId"]
    request=fixture_dispatches(root)[-1]
    assert len(fixture_dispatches(root))==2 and "retention coverage" in pending["submissionBlocker"]
    bb("workflows","stop",first,context=ctx)
    def inspect(hint=None):
        options=["--workflow",hint] if hint else []
        report=bb("openspec-loop","status",pending["handoff"],*options,context=ctx)
        assert not report.get("workflowId") and "retention coverage" in report["submissionBlocker"],report
        assert not fixture_record(root,pending["handoff"]).get("closed")
    inspect(first)
    bb("plugin","disable","workflows")
    bb("plugin","enable","workflows")
    inspect(first)

    def removed():
        return first not in [row["id"] for row in bb("workflows","list",context=ctx)]
    bb("plugin","disable","workflows")
    offset=root/"clock-offset"
    offset.write_text(str(2*86400000))
    try:
        bb("plugin","enable","workflows")
        until(removed,75)
    finally:
        offset.unlink(missing_ok=True)
    inspect(first)
    surviving=stock_launch(url,ctx,request["script"],request["args"])
    bb("workflows","stop",surviving,context=ctx)
    for hint in (None,first,surviving):
        inspect(hint)
    for index in range(48):
        item=stock_launch(url,ctx,filler,{"index":index})
        until(lambda:stock_status(bb,ctx,item)["status"]=="succeeded")
    page=bb("workflows","list","--limit","50",context=ctx)
    assert len(page)==50 and page[-1]["id"]==old and surviving in [row["id"] for row in page], page
    assert page[-1]["createdAt"]<fixture_record(root,pending["handoff"])["reservedAt"]
    inspect(surviving)
    duplicate=stock_launch(url,ctx,request["script"],request["args"])
    bb("workflows","stop",duplicate,context=ctx)
    inspect(duplicate)
    assert bb("openspec-loop",*start,context=ctx)["handoff"]==pending["handoff"]
    assert len(fixture_dispatches(root))==2
    print(json.dumps(dict(case="retention", restart=True, pruned=first, surviving=surviving, coverage="pending")))

def main(argv=None):
    stop_on_signals()
    cases=["fresh","phase-models","phase-models-no-primary","content","mode","close-apply","close-archive","ownership","retention","stale-release",
           "verify-only","verify-fallback","archive-dispatch","apply-drift","node-free-path"]
    parser=argparse.ArgumentParser()
    parser.add_argument("--case", choices=cases)
    selected=parser.parse_args(argv).case
    for case in [selected] if selected else cases:
        diagnostics = StockDiagnostics(case) if case in STOCK_EXPECTATIONS else None
        root = None
        try:
            with tempfile.TemporaryDirectory(prefix="loop-stock-") as temp:
                root=Path(temp).resolve()
                try:
                    run(root, case, diagnostics)
                except Exception:
                    if diagnostics is None:
                        print("Fixture events",events(root)[-40:])
                        pattern="*.log" if case=="node-free-path" else "*stdio.log"
                        for file in [root/"daemon.log",root/"server.log",*(root/"instance/logs").glob(pattern)]:
                            if file.exists(): print(file.name,file.read_text(errors="replace")[-1100:])
                    raise
        except Exception as error:
            if diagnostics is None:
                raise
            diagnostics.freeze(error)
            print(json.dumps(diagnostics.summary(error, root is None or not root.exists())), file=sys.stderr)
            return 1
    return 0


if __name__=="__main__":
    raise SystemExit(main())
