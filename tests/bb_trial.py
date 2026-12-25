"""Contributor greeting control. Live execution is a separate, explicit opt-in."""
import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import time

from bb_test_instance import APP, CLI, NODE, REPO, DisposableBB, inventory, stop_on_signals
from bb_scripted_delivery import ScriptedDelivery

FIXTURE = REPO / "tests/fixtures/greeting"


class TrialAssertion(AssertionError):
    def __init__(self, name):
        self.assertion = name
        super().__init__(name)


def require(report, name, condition):
    report.setdefault("assertions", {})[name] = bool(condition)
    if not condition:
        raise TrialAssertion(name)


def fingerprint(directory):
    """Hash selected source bytes and modes, including edits, excluding generated files."""
    rows = []
    for folder, dirs, files in os.walk(directory, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d not in (".git", "dist", "node_modules", "__pycache__"))
        for name in sorted(files):
            if name == ".git":
                continue
            path = Path(folder) / name
            rows.append([str(path.relative_to(directory)), path.stat().st_mode & 0o777,
                         hashlib.sha256(path.read_bytes()).hexdigest()])
    return hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest()


def seed(checkout):
    shutil.copytree(FIXTURE, checkout, dirs_exist_ok=True)
    for name in ["apply-change", "verify-change", "update-change"]:
        skill = checkout / "fixture-skills" / ("openspec-" + name) / "SKILL.md"
        skill.parent.mkdir(parents=True)
        skill.write_text("---\nname: openspec-" + name + "\ndescription: Fixture skill.\n---\nRecord the evidence word fixture-" + name + ".\n")


def greeting_outputs(checkout):
    def output(*args):
        return subprocess.check_output([NODE, "greet.mjs", *args], cwd=checkout, text=True, stderr=subprocess.DEVNULL)
    assert output("Ada") == "Hello, Ada!\n", "plain greeting output"
    assert json.loads(output("--json", "Ada")) == {"message": "Hello, Ada!"}, "JSON greeting output"
    subprocess.run([NODE, "--test", "greet.test.mjs"], cwd=checkout, check=True, capture_output=True)
    return {"text": "Hello, Ada!\n", "json": {"message": "Hello, Ada!"}}


def canonical_greeting_contract(text):
    """Check acceptance content, allowing independently chosen requirement names."""
    baseline = (FIXTURE / "openspec/specs/greeting/spec.md").read_text().split("## Requirements\n", 1)[1].strip()
    return baseline in text and all(part in text for part in ("--json", "message"))


def fixture_events(root):
    path = root / "events.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def verify_greeting(checkout, report):
    assertions = report["scripted"]["assertions"]
    assertions["greetingOutputs"] = False
    try:
        outputs = greeting_outputs(checkout)
    except (AssertionError, ValueError, subprocess.CalledProcessError):
        raise TrialAssertion("greetingOutputs") from None
    assertions["greetingOutputs"] = True
    return outputs


def configure_greeting_fixture(instance):
    root, bb = instance.root, instance.bb
    (root / "greeting-control").touch()
    bb("plugin", "enable", "provider-acp")
    agent = dict(id="loop-fixture", displayName="Loop fixture", command=NODE,
        args=[str(REPO / "tests/fixtures/agent.mjs")], env={"LOOP_FIXTURE_ROOT": str(root)},
        nativeReasoning=dict(configId="reasoning", supportedLevels=["medium"], defaultLevel="medium"),
        nativeSkillRoots={"project": ["fixture-skills"]})
    bb("plugin", "config", "provider-acp", "set", "customAgents", json.dumps([agent]))


def delivery_history(instance, submission, ctx):
    """Include every acknowledged successor, even for an interrupted trial."""
    ids = [submission["workflowId"]]
    for event in fixture_events(instance.root):
        if event["action"] != "advance-receipt" or event["notification"] not in ids:
            continue
        successor = event["receipt"].get("workflowId")
        if successor and successor not in ids:
            ids.append(successor)
    return [instance.history(run, ctx) for run in ids]


def run_scripted(instance, report, timeout=180):
    root, bb = instance.root, instance.bb
    report["scripted"] = dict(parentTurns="unavailable", childDispatches=0, usage="unavailable",
        paidModelCalls=0, interventionCount="unknown", assertions={}, controls=["initial assignment"])
    report["milestone"] = "configuring-scripted-provider"
    configure_greeting_fixture(instance)
    delivery = ScriptedDelivery(instance, report, timeout, fixture_events)
    try:
        _deliver_greeting(instance, report, delivery)
    except Exception as error:
        delivery.freeze(error)
        raise


def _deliver_greeting(instance, report, delivery):
    root, bb = instance.root, instance.bb
    parent = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
        "--machine", instance.machine["id"], "--provider", "acp-loop-fixture", "--model", "fixture",
        "--prompt", "LOOP_FIXTURE_START")
    parent_id = parent.get("thread", parent)["id"]
    report["milestone"] = "parent-launched"
    ctx = {"BB_THREAD_ID": parent_id}
    instance.trial_parent = parent_id
    delivery.parent = parent_id
    result = delivery.completion("archive-release")
    delivery.wait_name = "parent-idle"
    report["milestone"] = "confirmed-archive-observed"
    bb("thread", "wait", parent_id, "--status", "idle", "--timeout", "30s", context=ctx)
    delivery.wait_name = "assertions"
    submission = json.loads((root / "submission.json").read_text())
    histories = delivery_history(instance, submission, ctx)
    runs = [rows[0] for rows in histories]
    calls = [r for rows in histories for r in rows if r["type"] == "call"]
    observed = [dict(provider=r.get("resolvedProvider"), model=r.get("resolvedModel"),
                     reasoningLevel=r.get("resolvedReasoningLevel")) for r in calls]
    report["scripted"].update(parentTurns=sum(e["type"] == "turn/started" for e in instance.thread_events(parent_id)),
        childDispatches=len(calls), observedSelections=observed, usage="unavailable", paidModelCalls=0,
        workflowSourceSha256=runs[0]["sourceHash"], assertions={}, controls=["initial assignment"])
    report["milestone"] = "workflow-history-read"
    assertions = report["scripted"]["assertions"]
    assertions["phaseOrder"] = [r.get("phase") for r in calls] == ["Review", "Apply", "Verify", "Archive"]
    assertions["scriptedSelections"] = all(r["provider"] == "acp-loop-fixture" and r["model"] == "fixture" for r in observed)
    require(report, "phaseOrder", assertions["phaseOrder"])
    require(report, "phaseRuns", len(runs) == len(calls) and runs[-1]["id"] == result["workflowId"]
        and all(run.get("resumedFromRunId") == (runs[i - 1]["id"] if i else None)
                and run["id"] == call["runId"] and run["args"]["handoff"] == submission["handoff"]
                for i, (run, call) in enumerate(zip(runs, calls))))
    with contextlib.closing(sqlite3.connect((root / "instance/plugins/openspec-loop/data.db").as_uri() + "?mode=ro", uri=True)) as db:
        body = json.loads(db.execute("SELECT body FROM workflow_handoffs WHERE id=?", (submission["handoff"],)).fetchone()[0])
    accepted = {(a["run"], a["attempt"], a["phase"], a["call"], a["child"]): a["result"]
                for a in body["acceptances"] if not a.get("superseded")}
    outcomes = [accepted.get((run["id"], run["args"]["attempt"], call["phase"], call["id"], call["childThreadId"]), {})
                for run, call in zip(runs, calls[:-1])]
    require(report, "savedOutcomes", all(outcome.get("destination") == "next" for outcome in outcomes))
    verified = outcomes[-1]
    assertions["ordinaryChecksPreserved"] = result["outcome"]["checks"] == verified["checks"]
    report["scripted"]["outputs"] = verify_greeting(instance.checkout, report)
    report["milestone"] = "greeting-outputs-verified"
    native = [e for e in fixture_events(root) if e["action"] == "native-invocation"]
    assertions["nativeArchiveOnce"] = len(native) == 1
    archive = Path(result["outcome"]["archive"])
    assertions["archivedArtifacts"] = (not (instance.checkout / "openspec/changes/show-greeting").exists()
        and all((archive / name).is_file() for name in [".openspec.yaml", "proposal.md", "design.md", "tasks.md", "specs/greeting/spec.md"]))
    canonical = (instance.checkout / "openspec/specs/greeting/spec.md").read_text()
    assertions["canonicalSpec"] = canonical_greeting_contract(canonical)
    assertions["checkoutReleased"] = result["checkoutReleased"] is True
    # Confirm the workflow source came from the selected installed copy, not this driver's checkout.
    source = subprocess.check_output([NODE, "--input-type=module", "-e",
        'import {workflowSource} from "./src/workflow.ts"; process.stdout.write(workflowSource)'], cwd=instance.package)
    assertions["selectedWorkflowSource"] = all(run["sourceHash"] == hashlib.sha256(source).hexdigest() for run in runs)
    for name, passed in assertions.items():
        require(report, name, passed)
    report["milestone"] = "scripted-assertions-complete"
    report["status"] = "passed"


def collect_scripted(instance, report):
    """Retain passive BB evidence even when an assertion or completion wait fails."""
    summary = report.setdefault("scripted", {})
    try:
        parent = instance.trial_parent
        threads = {"parent": parent}
        submission_path = instance.root / "submission.json"
        if submission_path.exists():
            submission = json.loads(submission_path.read_text())
            histories = delivery_history(instance, submission, {"BB_THREAD_ID": parent})
            calls = [r for rows in histories for r in rows if r.get("type") == "call"]
            summary["childDispatches"] = len(calls)
            for index, call in enumerate(calls, 1):
                if call.get("childThreadId"):
                    threads[f"child-{index}"] = call["childThreadId"]
        events = {role: instance.thread_events(thread) for role, thread in threads.items()}
        summary["parentTurns"] = sum(e["type"] == "turn/started" for e in events["parent"])
        summary["parentWakeUps"] = max(0, summary["parentTurns"] - 1)
        summary["bbEventCounts"] = {role: len(rows) for role, rows in events.items()}
        # Shared classifier is also used by the live completion probe.
        from bb_live_probe import classify_interventions
        attribution = classify_interventions(events)
        summary["interventions"] = attribution
        summary["interventionCount"] = attribution["count"]
        complete = (len(threads) == len(calls) + 1 and len(calls) == 4
                    and all(any(e.get("type") == "client/turn/requested" for e in rows)
                            and any(e.get("type") == "turn/completed" for e in rows)
                            for rows in events.values()))
        summary["interventionEvidence"] = "complete" if complete else "incomplete"
        if not complete:
            summary["interventionCount"] = "unknown"
    except Exception:
        summary["interventionCount"] = "unknown"
        summary["interventionEvidence"] = "unavailable"


def execute(source, report_path, live=False, timeout=180, instance_factory=DisposableBB, scenario=None, seed_fixture=seed):
    source, report_path = Path(source).resolve(), Path(report_path).resolve()
    started = time.monotonic()
    report = dict(schemaVersion=1, scenario="live-completion" if live else "scripted-greeting", status="failed",
                  fixture={"sha256": "unavailable"}, package={"sha256": "unavailable"},
                  bbVersion=json.loads((APP / "package.json").read_text())["version"],
                  cleanup={"portsClosed": True, "servicesStopped": True}, usage="unavailable")
    instance, root, stage = None, None, "setup"
    try:
        report["milestone"] = "checking-source"
        report["fixture"]["sha256"] = fingerprint(FIXTURE)
        if not (source / "package.json").is_file():
            raise ValueError("Package source missing package.json")
        report["package"]["sha256"] = fingerprint(source)
        require(report, "pinnedNode", subprocess.check_output([NODE, "--version"], text=True).strip() == "v" + (REPO / ".node-version").read_text().strip())
        with tempfile.TemporaryDirectory(prefix="loop-trial-") as temp:
            root = Path(temp).resolve()
            if report_path.is_relative_to(root):
                raise ValueError("Report must be outside disposable root")
            instance = instance_factory(root, source=source,
                extra_env={"CODEX_HOME": os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))} if live else {})
            seed_fixture(instance.checkout)
            report["fixture"]["seedSha256"] = fingerprint(instance.checkout)
            try:
                report["milestone"] = "starting-services"
                with instance:
                    report["milestone"] = "services-ready"
                    instance.install()
                    report["package"]["installedSha256"] = fingerprint(instance.package)
                    require(report, "selectedPackageIdentity", report["package"]["installedSha256"] == report["package"]["sha256"])
                    report["milestone"] = "selected-package-installed"
                    stage = "execution"
                    try:
                        if scenario:
                            scenario(instance, report, timeout)
                        elif live:
                            from bb_live_probe import run_live
                            run_live(instance, report, timeout=timeout)
                        else:
                            run_scripted(instance, report, timeout)
                    finally:
                        if not live and hasattr(instance, "trial_parent"):
                            collect_scripted(instance, report)
            finally:
                report["cleanup"] = instance.cleanup
                observations = fixture_events(root)
                report["partialEvidence"] = {"fixtureEventCount": len(observations),
                    "phaseBegins": [e["stage"] for e in observations if e.get("action") == "cleared"],
                    "nativeArchiveInvocations": sum(e.get("action") == "native-invocation" for e in observations)}
    except Exception as error:
        # Preserve evidence without provider output, transcripts, local paths or env values.
        report["failure"] = {"type": type(error).__name__, "stage": stage,
                             "lastMilestone": report.get("milestone", "initializing")}
        if isinstance(error, TrialAssertion):
            report["failure"]["assertion"] = error.assertion
        if hasattr(error, "operation"):
            report["failure"]["operation"] = error.operation
        report["status"] = "failed"
    finally:
        report["cleanup"]["temporaryRootRemoved"] = root is None or not root.exists()
        report["usage"] = report.get("live", report.get("scripted", {})).get("usage", "unavailable")
        if not all(report["cleanup"].get(key) is True for key in ("portsClosed", "servicesStopped", "temporaryRootRemoved")):
            report["status"] = "failed"
            report.setdefault("failure", {"type": "TrialAssertion", "assertion": "teardown",
                "lastMilestone": report.get("milestone", "initializing")})
        report["elapsedSeconds"] = round(time.monotonic() - started, 3)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, indent=2) + "\n")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=REPO, help="Loop package source (including local edits)")
    parser.add_argument("--report", type=Path, required=True, help="JSON destination outside disposable root")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--live", action="store_true", help="Opt in to economical paid Codex completion probe")
    mode.add_argument("--revision", choices=["within", "beyond", "delivered"],
        help="Scripted real-BB accepted Apply revision regression (no paid models)")
    mode.add_argument("--live-revision", action="store_true", help="Opt in to native-parent accepted Apply revision probe")
    mode.add_argument("--brief-delivery", action="store_true",
        help="Scripted packaged brief preparation, replay and ownership checks (no paid models)")
    mode.add_argument("--live-brief-delivery", action="store_true",
        help="Opt in to one bounded native brief-to-archive trial including Apply response loss and native Verify")
    mode.add_argument("--brief-guidance-control", action="store_true",
        help="Observe fresh ordinary-parent guidance and workflow-child omission using deterministic ACP (no paid models)")
    mode.add_argument("--revision-retry-control", choices=["enabled", "disabled"],
        help="Exercise native trial setup with deterministic workers and the selected stock retry plugin state")
    parser.add_argument("--cli-mode", choices=["json", "text"], default="json",
        help="Parent advance output mode for scripted revision trials")
    parser.add_argument("--timeout", type=int)
    args = parser.parse_args()
    limit = 480 if args.live_brief_delivery else 300
    args.timeout = args.timeout if args.timeout is not None else (480 if args.live_brief_delivery else 180)
    parser.error(f"--timeout must be between 10 and {limit} seconds") if not 10 <= args.timeout <= limit else None
    scenario = None
    if args.revision:
        from bb_scripted_revision import run_scripted_revision
        def scenario(instance, report, timeout):
            return run_scripted_revision(instance, report, timeout,
                scope="beyond" if args.revision == "beyond" else "within",
                delivery="delivered" if args.revision == "delivered" else "lost", cli_mode=args.cli_mode)
    elif args.live_revision:
        from bb_live_revision import run_live_revision
        scenario = run_live_revision
    elif args.revision_retry_control:
        from bb_native_setup_control import run_control
        def scenario(instance, report, timeout):
            return run_control(instance, report, timeout, retry_enabled=args.revision_retry_control == "enabled")
    elif args.brief_delivery or args.live_brief_delivery:
        from bb_brief_delivery import run_scripted_brief, run_native_brief
        scenario = run_native_brief if args.live_brief_delivery else run_scripted_brief
    elif args.brief_guidance_control:
        from bb_brief_delivery import run_guidance_control
        scenario = run_guidance_control
    native_setup = args.live or args.live_revision or args.live_brief_delivery or args.revision_retry_control is not None
    seed_fixture = seed
    if args.brief_delivery or args.live_brief_delivery or args.brief_guidance_control:
        from bb_brief_delivery import seed_brief
        seed_fixture = seed_brief
    report = execute(args.source, args.report, native_setup, args.timeout, scenario=scenario, seed_fixture=seed_fixture)
    print(json.dumps({"status": report["status"], "report": str(args.report)}))
    return 0 if report["status"] == "passed" else 2 if report["status"] in ("blocked", "inconclusive") else 1


if __name__ == "__main__":
    stop_on_signals()
    raise SystemExit(main())
