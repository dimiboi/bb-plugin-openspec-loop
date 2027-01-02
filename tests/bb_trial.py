"""Contributor greeting control. Live execution is a separate, explicit opt-in."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

from bb_test_instance import APP, NODE, REPO, DisposableBB, fixture_events, inventory, stop_on_signals
from bb_test_instance import (TrialBB, disposable_workers_stopped, packaged_boundaries, qualify_stock_guard)
from bb_trial_evidence import interaction_counts, observed_widget, safe_verify_timing, verification_timing
from bb_scripted_delivery import ScriptedDelivery, remaining, safe_counts, verify_delivery, DeliveryFailure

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


def delivery_attempts(instance, submission, parent):
    return instance.loop_attempts(parent, submission["handoff"])


def run_scripted(instance, report, timeout=180):
    root, bb = instance.root, instance.bb
    report["scripted"] = dict(parentTurns="unavailable", childDispatches=0, usage="unavailable",
        paidModelCalls=0, interventionCount="unknown", assertions={}, controls=["initial assignment"])
    report["milestone"] = "configuring-scripted-provider"
    configure_greeting_fixture(instance)
    if report.get("variant") != "explicit":
        (root / "grant-continuation").touch()
    if report.get("variant") == "uncertain-apply":
        (root / "drop-spawn-reply").write_text("Apply")
        report["scripted"]["controls"].append("drop delegated Apply acknowledgement")
    if report.get("variant") == "repair":
        (root / "repair-greeting").touch()
        report["scripted"]["controls"].append("incorrect JSON key in first Apply")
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
        "--prompt", "LOOP_FIXTURE_START", timeout=remaining(delivery.deadline))
    parent_id = parent.get("thread", parent)["id"]
    report["milestone"] = "parent-launched"
    ctx = {"BB_THREAD_ID": parent_id}
    instance.trial_parent = parent_id
    delivery.parent = parent_id
    delivery.wait("submission", lambda _: delivery.handoff)
    try:
        result = delivery.completion("archive-release")
    except DeliveryFailure as error:
        if report.get("variant") != "uncertain-apply" or error.category != "launch-held":
            raise
        from bb_scripted_delivery import verify_uncertain_apply
        return verify_uncertain_apply(delivery)
    require(report, "expectedArchive", report.get("variant") != "uncertain-apply")
    delivery.wait_name = "parent-idle"
    report["milestone"] = "confirmed-archive-observed"
    bb("thread", "wait", parent_id, "--status", "idle", "--timeout", "30s", context=ctx)
    delivery.wait_name = "assertions"
    submission = json.loads((root / "submission.json").read_text())
    attempts = delivery_attempts(instance, submission, parent_id)
    from bb_trial_evidence import phase_observation
    from bb_scripted_revision import saved_acceptance
    prompts = [phase_observation(instance, attempt)[0] for attempt in attempts]
    observed = [a["selection"] for a in attempts]
    report["scripted"].update(parentTurns=sum(e["type"] == "turn/started" for e in instance.thread_events(parent_id)),
        childDispatches=len(attempts), observedSelections=observed, usage="unavailable", paidModelCalls=0,
        assertions={})
    report["milestone"] = "attempt-evidence-read"
    assertions = report["scripted"]["assertions"]
    repair = report.get("variant") == "repair"
    phases = ["Review", "Apply", "Verify"] + (["Apply", "Verify"] if repair else []) + ["Archive"]
    assertions["phaseOrder"] = [r["phase"] for r in attempts] == phases
    assertions["scriptedSelections"] = all(r["provider"] == "acp-loop-fixture" and r["model"] == "fixture" for r in observed)
    require(report, "phaseOrder", assertions["phaseOrder"])
    require(report, "phaseRuns", attempts[0]["runId"] == submission["runId"]
        and attempts[-1]["runId"] == result["runId"]
        and len({a["attempt"] for a in attempts}) == len({a["callId"] for a in attempts})
        == len({a["workerId"] for a in attempts}) == len(attempts)
        and all(a["predecessor"] == (attempts[i - 1]["runId"] if i else None)
                and a["state"] == "completed" for i, a in enumerate(attempts)))
    record, = [r for r in instance.loop_records(parent_id) if r["id"] == submission["handoff"]]
    outcomes = [saved_acceptance(record, a) for a in attempts[:-1]]
    require(report, "savedOutcomes", all(entry and entry["result"]["destination"] ==
        ("iterate" if repair and index == 2 else "next") for index, entry in enumerate(outcomes)))
    report["scripted"]["phases"] = phases
    if repair:
        require(report, "freshVerifyAfterRepair", outcomes[2]["result"]["findings"][0]["location"] == "greet.mjs"
                and outcomes[2]["fingerprint"] != outcomes[4]["fingerprint"])
    assertions["ordinaryChecksPreserved"] = result["outcome"]["checks"] == outcomes[-1]["result"]["checks"]
    from bb_scripted_delivery import notice_evidence, scripted_transitions
    trace = fixture_events(root)
    report["verifyTiming"] = verification_timing(attempts, outcomes, trace)
    delegated, transitions = scripted_transitions(instance, record, attempts, outcomes, trace,
        granted=report.get("variant") != "explicit")
    report["deliveryCounts"] = safe_counts(transitions)
    require(report, "claimsReleased", transitions["archiveReleases"] == 1)
    reports = delivery.reports()
    history = instance.thread_events(parent_id)
    notices = [notice_evidence(history, a["runId"], next((e.get("replyDigest") for e in reports
               if e["notification"] == a["runId"] and not e["injected"]), None)) for a in attempts if a["runId"] not in delegated]
    assertions["genuineAcceptedNotices"] = all(e.get("accepted") == "observed" for e in notices)
    counts = report["deliveryCounts"] = {**verify_delivery(trace, history, parent_id, submission, attempts,
                                                            delegated=delegated), **transitions}
    assertions["savedNoticeSequencesMatchAcceptedRequests"] = counts["acceptedNotices"] == len(attempts) - len(delegated)
    collect_scripted(instance, report)
    delivery.wait_name = "rendered-release"
    counts["renderedPreviews"] = observed_widget(instance, "released", attempts)
    delivery.wait_name = "assertions"
    require(report, "noInterventions", counts["interventionCount"] == counts["approvals"] == 0)
    report["scripted"]["completionNotices"] = notices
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
    # Compare a stable assignment line from the selected installed source with the real BB input.
    expected = subprocess.check_output([NODE, "--input-type=module", "-e",
        'import {phaseAssignment} from "./src/assignment.ts"; '
        r'process.stdout.write(phaseAssignment({change:"show-greeting"}, "Review").split("\n")[1])'],
        cwd=instance.package, text=True, timeout=15)
    actual = prompts[0].splitlines()[3]
    assertions["selectedReviewAssignment"] = actual == expected
    report["scripted"]["reviewDirectionSha256"] = hashlib.sha256(actual.encode()).hexdigest()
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
        calls = []
        if submission_path.exists():
            submission = json.loads(submission_path.read_text())
            calls = delivery_attempts(instance, submission, parent)
            summary["childDispatches"] = len(calls)
            for index, call in enumerate(calls, 1):
                if call.get("workerId"):
                    threads[f"child-{index}"] = call["workerId"]
        events = {role: instance.thread_events(thread) for role, thread in threads.items()}
        summary["parentTurns"] = sum(e["type"] == "turn/started" for e in events["parent"])
        from bb_live_probe import completion_notices, notice_request_ids, starting_notice
        matches = completion_notices(events["parent"], parent, calls)
        summary["parentWakeUps"] = sum(starting_notice(events["parent"], match) for match in matches if match)
        summary["bbEventCounts"] = {role: len(rows) for role, rows in events.items()}
        # Shared classifier is also used by the live completion probe.
        from bb_live_probe import classify_interventions
        run_ids = {run_id for call in calls if (run_id := call.get("runId"))}
        notices = notice_request_ids(matches)
        attribution = classify_interventions(events, notice_ids=notices)
        summary["interventions"] = attribution
        summary["interventionCount"] = attribution["count"]
        expected = 6 if report.get("variant") == "repair" else 4
        delegated = report.get("deliveryCounts", {}).get("delegatedTransitions", 0)
        complete = (len(threads) == len(calls) + 1 and len(run_ids) == len(calls) == expected
                    and type(delegated) is int and len(notices) == expected - delegated
                    and all(any(e.get("type") == "client/turn/requested" for e in rows)
                            and any(e.get("type") == "turn/completed" for e in rows)
                            for rows in events.values()))
        summary["interventionEvidence"] = "complete" if complete else "incomplete"
        if not complete:
            summary["interventionCount"] = "unknown"
        elif "deliveryCounts" in report:
            report["deliveryCounts"].update(interventionCount=summary["interventionCount"],
                approvals=attribution["observedApprovals"],
                **interaction_counts(attribution, complete),
                workerTurns=sum(e["type"] == "turn/completed" for role, rows in events.items() if role != "parent"
                                for e in rows))
    except Exception:
        summary["interventionCount"] = "unknown"
        summary["interventionEvidence"] = "unavailable"


SCRIPTED_SCENARIOS = ("scripted-greeting", "scripted-brief-delivery", "scripted-apply-revision",
                      "scripted-same-call-validation", "unpaid-parent-guidance-transport")
REVISIT_VARIANTS = ("combined", "verify", "twice", "unchanged", "clean", "eighth")
DECISION_VARIANTS = ("idle", "active", "cancel", "lost")
TRIAL_VARIANTS = (*DECISION_VARIANTS, "default", "explicit", "uncertain-apply", "within", "beyond", "delivered", "repair", *REVISIT_VARIANTS)
TRIAL_PHASES = ("Review", "Revise", "Apply", "Verify", "Archive")


def allowed(value, choices):
    return value if isinstance(value, str) and value in choices else "unavailable"


def delivery_details(evidence):
    choices = {
        "wait": ("submission", "apply-acceptance", "early-replay", "apply-completion",
                 "decision-replay", "owner-resume", "revise-clearance", "active-replay",
                 "scope-review", "review-completion", "archive-release", "closed-replay",
                 "parent-idle", "assertions", "apply-clearance", "repair-clearance", "repair-replay", "repair-inspection",
                 "progress-stop", "restart", "stale-answer", "decision-form", "decision-idle", "rendered-decision",
                 "rendered-release", "rendered-repair", "rendered-held", "later-review", "later-replay"),
        "phase": TRIAL_PHASES,
        "successorPhase": TRIAL_PHASES,
        "successorClearance": ("pending", "gate-error", "cleared"),
        "executionState": ("reserved", "dispatching", "running", "cancelling", "held", "completed",
                           "failed", "interrupted", "cancelled", "archived", "deleted", "rejected"),
        "category": ("settlement", "inspection", "command", "malformed", "deadline",
                     "settlement-window", "control-deadline", "pending", "ambiguous",
                     "owner-stale", "owner-answer", "owner-resume", "fixture", "timeout",
                     "archive-held", "lineage", "assertion", "blocked", "resume-refused",
                     "answer-refused", "launch-held"),
    }
    choices["successorStatus"] = choices["executionState"]
    evidence_keys = ("notice", "accepted", "fixtureReport", "reply", "successor", "injected")
    choices.update(dict.fromkeys(evidence_keys, ("observed", "absent")))
    result = {key: allowed(evidence.get(key), values) for key, values in choices.items()}
    for key, allowed_values in (("priorPhase", TRIAL_PHASES), ("priorState", choices["executionState"]),
                                ("holdNotice", ("observed", "absent")), ("holdAccepted", ("observed", "absent")),
                                ("cancellationSource", ("owner", "external", "abandoned")),
                                ("cancellationState", ("requested", "acknowledged", "uncertain"))):
        if key in evidence:
            result[key] = allowed(evidence[key], allowed_values)
    for key in ("checkoutReleased", "answerRecorded"):
        value = evidence.get(key)
        result[key] = value if isinstance(value, bool) else "unavailable"
    return result


def cleanup_details(evidence):
    return {key: evidence[key] if isinstance(evidence.get(key), bool) else "unavailable"
            for key in ("portsClosed", "servicesStopped", "temporaryRootRemoved") +
            (("workersStopped",) if "workersStopped" in evidence else ())}


def decision_summary(report):
    decision = report.get("decision")
    if not isinstance(decision, dict):
        return {}
    fields = ("receipts", "resolutions", "resumptions", "approvals", "cancellations", "scriptedResponses",
              "humanResponses", "pendingPreviews", "renderedPreviews", "renderedForms")
    return {"decision": dict(delivery=allowed(decision.get("delivery"), ("active", "idle", "unknown")),
        **{key: n if type(n := decision.get(key)) is int and n >= 0 else "unavailable" for key in fields})}


def failure_summary(report):
    return {
        "status": allowed(report.get("status"), ("failed", "blocked", "inconclusive")),
        "scenario": allowed(report.get("scenario"), SCRIPTED_SCENARIOS),
        "variant": allowed(report.get("variant"), TRIAL_VARIANTS),
        "failureStage": allowed(report.get("failure", {}).get("stage"),
                                ("setup", "execution", "collection", "teardown")),
        "delivery": delivery_details(report.get("delivery", {})),
        **decision_summary(report),
        **({"verifyTiming": safe_verify_timing(report["verifyTiming"])} if "verifyTiming" in report else {}),
        **({"deliveryCounts": safe_counts(report["deliveryCounts"])} if "deliveryCounts" in report else {}),
        "cleanup": cleanup_details(report["cleanup"]),
        "secondaryFailures": [value for value in report.get("secondaryFailures", [])
                              if allowed(value, ("scripted-history", "fixture-trace", "service-teardown",
                                                 "temporary-root", "stock-access")) != "unavailable"],
    }


def record_trial_failure(report, error, stage):
    failure = {"type": type(error).__name__, "stage": stage,
               "lastMilestone": report.get("milestone", "initializing")}
    if isinstance(error, TrialAssertion):
        failure["assertion"] = error.assertion
    operation = getattr(error, "operation", None)
    if isinstance(operation, str):
        prefix, noun, verb = (operation.split(" ") + ["", ""])[:3]
        commands = {
            "environment": ("create",), "machine": ("list",),
            "openspec-loop": ("advance", "prepare", "release", "resume", "start", "status"),
            "plugin": ("config", "disable", "enable", "install", "list", "rpc"),
            "project": ("create",), "provider": ("list", "models"), "settings": ("ai-services",),
            "thread": ("list", "queue", "show", "spawn", "stop", "tell", "wait"),
        }
        if prefix == "bb" and verb in commands.get(noun, ()) and operation == f"bb {noun} {verb}":
            failure["operation"] = operation
    report["failure"] = failure
    report["status"] = "failed"


def record_secondary_failure(report, label, stage):
    if label not in report["secondaryFailures"]:
        report["secondaryFailures"].append(label)
    if "failure" not in report:
        record_trial_failure(report, TrialAssertion(label), stage)


def collect_teardown(instance, root, report):
    try:
        report["cleanup"] = cleanup_details(instance.cleanup)
        if instance.cleanup.get("errors") or any(
                report["cleanup"][key] is not True for key in ("portsClosed", "servicesStopped")):
            record_secondary_failure(report, "service-teardown", "teardown")
    except Exception:
        report["cleanup"] = cleanup_details({})
        record_secondary_failure(report, "service-teardown", "teardown")
    if isinstance(instance, DisposableBB) and not instance.enable_workflows:
        try:
            stopped = disposable_workers_stopped(root)
            accesses = sum(row["action"] == "stock-attempt" for row in packaged_boundaries(root))
            report["cleanup"]["workersStopped"] = stopped
            report["workflows"] = {"attemptedAccesses": accesses}
            if not stopped or accesses:
                record_secondary_failure(report, "service-teardown" if not stopped else "stock-access", "teardown")
        except Exception:
            record_secondary_failure(report, "service-teardown", "teardown")
    try:
        observations = fixture_events(root)
        report["partialEvidence"] = {"fixtureEventCount": len(observations),
            "phaseBegins": [allowed(e.get("stage"), TRIAL_PHASES)
                            for e in observations if e.get("action") == "cleared"],
            "nativeArchiveInvocations": sum(e.get("action") == "native-invocation" for e in observations)}
    except Exception:
        report["partialEvidence"] = dict.fromkeys(
            ("fixtureEventCount", "phaseBegins", "nativeArchiveInvocations"), "unavailable")
        record_secondary_failure(report, "fixture-trace", "collection")


def execute(source, report_path, live=False, timeout=180, instance_factory=TrialBB, scenario=None, seed_fixture=seed,
            *, scenario_name=None, variant=None):
    source, report_path = Path(source).resolve(), Path(report_path).resolve()
    started = time.monotonic()
    report = dict(schemaVersion=1, scenario=scenario_name or ("live-completion" if live else "scripted-greeting"),
                  status="failed", variant=variant or "default",
                  fixture={"sha256": "unavailable"}, package={"sha256": "unavailable"},
                  bbVersion="unavailable", cleanup={"portsClosed": True, "servicesStopped": True},
                  secondaryFailures=[], usage="unavailable")
    root, stage = None, "setup"
    try:
        report["bbVersion"] = json.loads((APP / "package.json").read_text())["version"]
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
            entered, body_error, stage = False, None, "setup"
            try:
                report["milestone"] = "starting-services"
                with instance:
                    entered = True
                    try:
                        report["milestone"] = "services-ready"
                        if isinstance(instance, DisposableBB) and not instance.enable_workflows:
                            qualify_stock_guard(instance)
                        instance.install()
                        report["package"]["installedSha256"] = fingerprint(instance.package)
                        require(report, "selectedPackageIdentity", report["package"]["installedSha256"] == report["package"]["sha256"])
                        report["milestone"] = "selected-package-installed"
                        stage = "execution"
                        if scenario:
                            scenario(instance, report, timeout)
                        elif live:
                            from bb_live_probe import run_live
                            run_live(instance, report, timeout=timeout)
                        else:
                            run_scripted(instance, report, timeout)
                    except SystemExit as error:
                        if error.code in (130, 143):
                            report["interrupted"] = True
                            record_trial_failure(report, error, stage)
                        raise
                    except Exception as error:
                        body_error = error
                        record_trial_failure(report, error, stage)
                        raise
                    finally:
                        if not live and "delivery" not in report and "deliveryCounts" not in report and hasattr(instance, "trial_parent"):
                            try:
                                collect_scripted(instance, report)
                            except Exception:
                                record_secondary_failure(report, "scripted-history", "collection")
            except Exception as error:
                if not entered:
                    record_trial_failure(report, error, stage)
                elif error is not body_error:
                    record_secondary_failure(report, "service-teardown", "teardown")
            finally:
                collect_teardown(instance, root, report)
            stage = "teardown"
    except Exception as error:
        if stage == "teardown":
            record_secondary_failure(report, "temporary-root", "teardown")
        else:
            record_trial_failure(report, error, "setup")
    finally:
        report["cleanup"]["temporaryRootRemoved"] = root is None or not root.exists()
        if not report["cleanup"]["temporaryRootRemoved"]:
            record_secondary_failure(report, "temporary-root", "teardown")
        report["usage"] = report.get("live", report.get("scripted", {})).get("usage", "unavailable")
        if report["scenario"] in ("scripted-greeting", "scripted-brief-delivery", "scripted-apply-revision"):
            report["deliveryCounts"] = safe_counts(report.get("deliveryCounts", {}))
        if report["scenario"] in SCRIPTED_SCENARIOS:
            if report["status"] != "passed":
                report["delivery"] = delivery_details(report.get("delivery", {}))
        report["elapsedSeconds"] = round(time.monotonic() - started, 3)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, indent=2) + "\n")
    return report


def main(*, rendered_idle=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=REPO, help="Loop package source (including local edits)")
    parser.add_argument("--report", type=Path, required=True, help="JSON destination outside disposable root")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--live", action="store_true", help="Opt in to economical paid Codex completion probe")
    mode.add_argument("--uncertain-apply", action="store_true", help="Drop the delegated Apply acknowledgement")
    mode.add_argument("--explicit", action="store_true", help="Scripted greeting with explicit parent advances")
    mode.add_argument("--repair", action="store_true", help="Scripted greeting with a Verify finding and repair")
    mode.add_argument("--decision", choices=DECISION_VARIANTS,
        help="Scripted native Verify question via the packaged ACP tool bridge")
    mode.add_argument("--revision", choices=["within", "beyond", "delivered", *REVISIT_VARIANTS],
        help="Scripted real-BB plan revision and repair controls (no paid models)")
    mode.add_argument("--live-revision", action="store_true", help="Opt in to native-parent accepted Apply revision probe")
    mode.add_argument("--brief-delivery", action="store_true",
        help="Scripted packaged brief preparation, replay and ownership checks (no paid models)")
    mode.add_argument("--live-brief-delivery", action="store_true",
        help="Opt in to one bounded native brief-to-archive trial including Apply response loss and native Verify")
    mode.add_argument("--brief-guidance-control", action="store_true",
        help="Observe fresh ordinary-parent guidance and workflow-child omission using deterministic ACP (no paid models)")
    mode.add_argument("--same-call-validation", action="store_true",
        help="Observe rejected and accepted results in the same worker call with zero corrective turns")
    mode.add_argument("--revision-retry-control", choices=["enabled", "disabled"],
        help="Exercise native trial setup with deterministic workers and the selected provider-retry plugin state")
    parser.add_argument("--cli-mode", choices=["json", "text"], default="json",
        help="Parent advance output mode for scripted revision trials")
    parser.add_argument("--timeout", type=int)
    args = parser.parse_args()
    if rendered_idle and any((args.live, args.live_revision, args.brief_delivery, args.live_brief_delivery,
            args.brief_guidance_control, args.same_call_validation, args.revision_retry_control, args.explicit,
            args.decision not in (None, "idle"), args.revision not in (None, "combined"))):
        parser.error("The rendered trial supports the greeting, --uncertain-apply, --repair, --decision idle or --revision combined")
    limit = 480 if args.live_brief_delivery else 300
    args.timeout = args.timeout if args.timeout is not None else (480 if args.live_brief_delivery else 180)
    parser.error(f"--timeout must be between 10 and {limit} seconds") if not 10 <= args.timeout <= limit else None
    scenario, scenario_name, variant = None, None, "default"
    if args.uncertain_apply:
        scenario_name, variant = "scripted-greeting", "uncertain-apply"
    elif args.explicit:
        scenario_name, variant = "scripted-greeting", "explicit"
    elif args.repair:
        scenario_name, variant = "scripted-greeting", "repair"
    elif args.decision:
        from bb_scripted_revision import run_scripted_revision
        scenario_name, variant = "scripted-apply-revision", args.decision
        def scenario(instance, report, timeout):
            if rendered_idle:
                require(report, "browserObserver", isinstance(instance, rendered_idle))
            run_scripted_revision(instance, report, timeout, variant="verify", decision=variant)
            if rendered_idle:
                require(report, "observedBothViews", all(report["decision"].get(key) == 1
                        for key in ("pendingPreviews", "renderedPreviews", "renderedForms")))
    elif args.revision:
        from bb_scripted_revision import run_scripted_revision
        scenario_name, variant = "scripted-apply-revision", args.revision
        def scenario(instance, report, timeout):
            if variant in REVISIT_VARIANTS:
                return run_scripted_revision(instance, report, timeout, variant=variant, cli_mode=args.cli_mode)
            return run_scripted_revision(instance, report, timeout,
                scope="beyond" if args.revision == "beyond" else "within",
                delivery="delivered" if args.revision == "delivered" else "lost", cli_mode=args.cli_mode)
    elif args.same_call_validation:
        from bb_same_call_validation import run_validation
        scenario, scenario_name = run_validation, "scripted-same-call-validation"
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
        if args.brief_delivery:
            scenario_name = "scripted-brief-delivery"
    elif args.brief_guidance_control:
        from bb_brief_delivery import run_guidance_control
        scenario, scenario_name = run_guidance_control, "unpaid-parent-guidance-transport"
    if rendered_idle and not args.decision:
        run_case = scenario or run_scripted
        def scenario(instance, report, timeout):
            require(report, "browserObserver", isinstance(instance, rendered_idle))
            run_case(instance, report, timeout)
            require(report, "observedHeld" if variant == "uncertain-apply" else "observedRelease",
                    report["deliveryCounts"]["renderedPreviews"] == 1)
            if variant == "combined":
                require(report, "observedRepair", report["revision"]["repairPreviews"] == 1)
    native_setup = args.live or args.live_revision or args.live_brief_delivery or args.revision_retry_control is not None
    seed_fixture = seed
    if args.brief_delivery or args.live_brief_delivery or args.brief_guidance_control:
        from bb_brief_delivery import seed_brief
        seed_fixture = seed_brief
    report = execute(args.source, args.report, native_setup, args.timeout, instance_factory=rendered_idle or TrialBB,
                     scenario=scenario, seed_fixture=seed_fixture,
                     scenario_name=scenario_name, variant=variant)
    if report["status"] != "passed" and not native_setup:
        print(json.dumps(failure_summary(report)))
    elif not native_setup:
        print(json.dumps(dict(status="passed", scenario=allowed(report.get("scenario"), SCRIPTED_SCENARIOS),
                              variant=allowed(report.get("variant"), TRIAL_VARIANTS),
                              cleanup=cleanup_details(report["cleanup"]), **decision_summary(report),
                              verifyTiming=safe_verify_timing(report.get("verifyTiming")),
                              deliveryCounts=safe_counts(report.get("deliveryCounts", {})))))
    else:
        print(json.dumps({"status": report["status"], "report": str(args.report)}))
    return 0 if report["status"] == "passed" else 2 if report["status"] in ("blocked", "inconclusive") else 1


if __name__ == "__main__":
    stop_on_signals()
    raise SystemExit(main())
