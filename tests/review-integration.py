"""Exercise Loop phase execution and Archive recovery on disposable packaged BB."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import time

from bb_test_instance import (DisposableBB, WaitTimeout, archive_closeout, bounded_cli, copy_package, rpc,
                              disposable_workers_stopped, fixture_events, packaged_boundaries, packaged_observer,
                              qualify_stock_guard, stop_on_signals, time_left, until)
from bb_trial import cleanup_details, configure_greeting_fixture, seed
from bb_live_probe import classify_interventions, completion_notices, notice_request_ids, starting_notice
from bb_rendered_decision import WebDriverError, observe_lost_admission
from bb_scripted_delivery import assistant_messages, delivery_counts, directive, fixture_notice
from bb_trial_evidence import phase_observation


def milestone_package(root):
    package = copy_package(root)
    sources = package / "src"
    assert not (sources / "stock.ts").exists()
    assert not (sources / "workflow.ts").exists()
    for source in [package / "server.ts", *sources.rglob("*.ts")]:
        assert "/api/v1/plugins/workflows/cli" not in source.read_text(), source
    return package


def run(root, case="review", cleanup=None):
    instance = DisposableBB(root, enable_workflows=False, extra_env=packaged_observer(root))
    if cleanup is not None:
        instance.cleanup = cleanup
    seed(instance.checkout)
    with instance:
        bb = instance.bb
        configure_greeting_fixture(instance)
        qualify_stock_guard(instance)
        package = milestone_package(root)
        bb("plugin", "install", str(package), "--yes")
        review = case in ("review", "lost-admission")
        if review:
            (root / "review-only").touch()
            (root / "pause-first").touch()
            if case == "lost-admission":
                (root / "drop-admission-reply").touch()
        parent = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
                    "--machine", instance.machine["id"], "--provider", "acp-loop-fixture", "--model", "fixture",
                    "--prompt", "LOOP_FIXTURE_START" if review else "Ready")
        owner = parent.get("thread", parent)["id"]
        (root / "owner").write_text(owner)
        context = {"BB_THREAD_ID": owner}
        bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s", context=context)
        environment = bb("thread", "show", owner)["environment"]["id"]
        if case == "lost-admission":
            evidence = lost_admission(instance, context)
        elif not review:
            evidence = direct_delivery(instance, context, case)
        else:
            evidence = review_only(instance, context, environment)
            direct, = instance.loop_attempts(owner)
            closed = bb("openspec-loop", "close", direct["handoffId"], context=context)
            assert closed["disposition"] == "owner-closed" and closed["checkoutReleased"], closed
            evidence["prepared"] = prepared_review(instance, context)
    instance.cleanup["workersStopped"] = disposable_workers_stopped(root)
    assert instance.cleanup == {"portsClosed": True, "servicesStopped": True, "workersStopped": True}, instance.cleanup
    assert not any(e["action"] == "stock-attempt" for e in packaged_boundaries(root))
    return {**evidence, "workflows": "disabled", "stockAttempts": 0, "cleanup": instance.cleanup}


def review_counts(instance, owner, history):
    attempt, = instance.loop_attempts(owner)
    matches = completion_notices(history, owner, [attempt])
    handling, = matches
    assert handling and fixture_notice(handling["notice"], attempt["runId"]) and starting_notice(history, handling)
    worker = instance.thread_events(attempt["workerId"])
    phase_observation(instance, attempt, events=worker)
    counts = delivery_counts(fixture_events(instance.root), owner, attempt["handoffId"], history)
    interventions = classify_interventions({"parent": history, "worker": worker}, notice_ids=notice_request_ids(matches))
    assert interventions["count"] == 0
    counts.update(parentWakeUps=1, acceptedNotices=1, interventionCount=interventions["count"],
                  workerTurns=sum(e["type"] == "turn/completed" for e in worker))
    return counts


def lost_admission(instance, context):
    root, bb, owner = instance.root, instance.bb, context["BB_THREAD_ID"]
    dropped, = [e for e in fixture_events(root) if e["action"] == "admission-reply-dropped"]
    assert dropped["thread"] == owner and not (root / "submission.json").exists()
    attempt, = instance.loop_attempts(owner)
    assert attempt["phase"] == "Review" and attempt["workerId"]
    (root / "pause-first").unlink()
    until(lambda: any(e["action"] == "loop-review-notice" and e["runId"] == attempt["runId"]
                      for e in fixture_events(root)), timeout=45)
    bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s")
    instance.restart()
    row, = rpc(bb, root, "closeout", {"threadId": owner})["rows"]
    assert row["kind"] == "handoff" and row["id"] == attempt["handoffId"]
    view = rpc(bb, root, "loopDeliveryView", dict(ownerThreadId=owner, handoffId=row["id"]))["delivery"]
    assert view["current"]["runId"] == attempt["runId"]
    receipt = bb("openspec-loop", "status", row["id"], context=context)
    assert receipt["runId"] == attempt["runId"] and "previewDirective" not in receipt
    assert receipt["execution"]["workerId"] == attempt["workerId"] and not receipt["checkoutReleased"]
    rendered = os.environ.get("LOOP_RENDERED_DECISION") == "1"
    if rendered:
        recovered, = instance.loop_attempts(owner, row["id"])
        assert recovered["runId"] == attempt["runId"] and recovered["workerId"] == attempt["workerId"]
        assert recovered["state"] == "completed"
        instance.trial_parent = owner
        observe_lost_admission(instance, recovered, receipt["change"])
    history = instance.thread_events(owner)
    counts = review_counts(instance, owner, history)
    assert counts["receivedDirectives"] == counts["assistantDirectives"] == counts["assistantMessages"] == 0
    assert not any(e["action"] == "start-receipt" for e in fixture_events(root))
    assert len(instance.loop_attempts(owner)) == 1
    spawn, = [e for e in packaged_boundaries(root) if e["action"] == "spawn-request"]
    assert spawn["metadata"]["runId"] == attempt["runId"]
    return dict(case="lost-admission", deliveryCounts=counts, childDispatches=1, recoveredAfterRestart=True,
                renderedComposerRecovery=True if rendered else "unavailable")


def review_only(instance, context, environment):
    root, bb, owner = instance.root, instance.bb, context["BB_THREAD_ID"]
    launch = json.loads((root / "submission.json").read_text())
    run_id = launch["runId"]
    assert launch["previewDirective"] == directive(launch["handoff"])
    message, = assistant_messages(instance.thread_events(owner))
    assert message["data"]["item"]["text"].splitlines()[-1] == launch["previewDirective"]
    try:
        assert run_id.startswith("loop_") and launch["phase"] == "Review", launch
        until(lambda: any(row.get("action") == "cleared" and row.get("runId") == run_id
                          for row in fixture_events(root)), timeout=30)
        active = bb("openspec-loop", "status", run_id, context=context)["execution"]
        worker = active["workerId"]
        thread = bb("thread", "show", worker)
        assert thread["environment"]["id"] == environment
        assert active["selection"] == {"provider": "acp-loop-fixture", "model": "fixture", "reasoningLevel": "medium"}
    finally:
        (root / "pause-first").unlink(missing_ok=True)
    # Await the real lifecycle notice without polling Loop status to drive reconciliation.
    until(lambda: any(row.get("action") == "loop-review-notice" and row.get("runId") == run_id
                      for row in fixture_events(root)), timeout=25)
    bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s", context=context)
    receipt = bb("openspec-loop", "status", run_id, context=context)
    saved = receipt["execution"]
    assert saved["completion"]["kind"] == "completed" and saved["notice"]["state"] == "sent", receipt
    assert saved["workerId"] == worker and saved["acceptance"]["result"]["destination"] == "next", receipt
    dispatches = [event["data"] for event in instance.thread_events(worker) if event["type"] == "client/turn/requested"]
    assert len(dispatches) == 1 and dispatches[0]["source"] == "spawn", dispatches
    dispatch = dispatches[0]
    assert dispatch["requestId"] == saved["completion"]["requestId"]
    assert dispatch["execution"]["model"] == "fixture" and dispatch["execution"]["reasoningLevel"] == "medium"
    inherited = next(event["data"]["execution"]["permissionMode"] for event in instance.thread_events(owner)
                     if event["type"] == "client/turn/requested")
    assert inherited == saved["permissionMode"] == dispatch["execution"]["permissionMode"]
    notices = [row for row in fixture_events(root) if row.get("action") == "loop-review-notice"]
    assert len(notices) == 1 and notices[0]["thread"] == owner and notices[0]["accepted"] is True, notices
    assert receipt["checkoutReleased"] is False
    assert (instance.checkout / "openspec/changes/show-greeting").is_dir()
    history = instance.thread_events(owner)
    assert assistant_messages(history) == [message] and "previewDirective" not in receipt
    view = rpc(bb, root, "loopDeliveryView", dict(ownerThreadId=owner, handoffId=launch["handoff"],
                                               runId=run_id))["delivery"]
    assert view["selected"]["workerId"] == worker and view["selected"]["outcome"] == "next"
    counts = review_counts(instance, owner, history)
    assert counts["receivedDirectives"] == counts["assistantDirectives"] == counts["assistantMessages"] == 1
    return dict(review="accepted", parentNotice="sent", deliveryCounts=counts)


def prepared_review(instance, context):
    root, bb, owner = instance.root, instance.bb, context["BB_THREAD_ID"]
    brief = ('Greeting agreement "meadow"\n- Preserve non-ASCII names in JSON output.\n'
             '- For an empty JSON name use "Guest".\n')
    finding = {"destination": "iterate", "reason": "The plan leaves out Unicode handling.", "checks": [],
               "findings": [{"location": "proposal.md#what-changes",
                             "evidence": "The JSON proposal includes an empty-name fallback and has no Unicode case.",
                             "expected": "Add a criterion for retaining Unicode names."}]}
    request = {"kind": "scope", "planRevision": True, "question": "Which fallback label is authorized?",
               "evidence": "proposal.md#empty-names specifies a fallback label that needs an owner decision.",
               "consequence": "Update the empty-name criterion and independently review the plan."}
    escalation = {"destination": "escalate", "reason": "Confirm the fallback label.", "findings": [], "checks": []}
    directions = ["Use Visitor for an empty JSON name.", "Use Neighbor for an empty JSON name."]
    omitted = {
        "proposal.md": "\n- Retain Unicode characters when encoding names as JSON.\n",
        "design.md": "\nUse JSON encoding that preserves Unicode names.\n",
        "tasks.md": "\n- [ ] Verify JSON round trips for Unicode names\n",
        "specs/greeting/spec.md": ("\n#### Scenario: Unicode JSON name\n"
                                   "- **WHEN** invoked with a Unicode name in JSON mode\n"
                                   "- **THEN** decoding the response recovers the original name\n"),
    }
    initial = {
        "proposal.md": "\n## Empty names\nIn JSON mode, substitute Guest for an empty name.\n",
        "design.md": "\nUse Guest as the default in JSON mode.\n",
        "tasks.md": "\n- [ ] Test the Guest fallback in JSON mode\n",
        "specs/greeting/spec.md": ("\n#### Scenario: Empty JSON name\n"
                                   "- **WHEN** invoked with an empty name in JSON mode\n"
                                   "- **THEN** the message greets Guest\n"),
    }
    change = instance.checkout / "openspec/changes/show-greeting"
    for path, addition in initial.items():
        with (change / path).open("a") as file:
            file.write(addition)
    (root / "prepared-review.json").write_text(json.dumps({
        "brief": brief, "finding": finding, "request": request, "escalation": escalation,
        "directions": directions, "omitted": omitted,
    }))

    def without_brief(output):
        serialized = json.dumps(output, ensure_ascii=False)
        assert all(json.dumps(line, ensure_ascii=False)[1:-1] not in serialized
                   for line in brief.splitlines()), "brief text appeared outside its field"

    def loop(*args):
        reply = bb("openspec-loop", *args, context=context)
        without_brief(reply)
        if args[0] == "start":
            assert reply["previewDirective"] == directive(handoff)
        else:
            assert "previewDirective" not in reply
        return reply

    preparation = bb("openspec-loop", "prepare", "show-greeting", "--existing-plan", "--brief", brief, context=context)
    handoff = preparation["id"]
    assert preparation["brief"] == brief
    assert bb("openspec-loop", "status", handoff, context=context)["brief"] == brief
    launch = loop("start", "show-greeting")
    assert launch["handoff"] == handoff and launch["phase"] == "Review"
    answers, prior, workers = [], [], set()

    def complete(receipt, phase, destination, result=None, decision=None):
        run_id = receipt["runId"]
        attempt = until(lambda: next((row for row in instance.loop_attempts(owner, handoff)
                                     if row["runId"] == run_id and row["workerId"]), None), timeout=30)
        worker = attempt["workerId"]
        assert worker not in workers
        workers.add(worker)
        bb("thread", "wait", worker, "--status", "idle", "--timeout", "30s", context=context)
        report = loop("status", run_id)
        execution = report["execution"]
        assert report["phase"] == phase and execution["completion"]["kind"] == "completed", report
        assert execution["acceptance"]["result"]["destination"] == destination, report
        assert report["latest"]["result"] == execution["acceptance"]["result"], report
        if result is not None:
            assert report["latest"]["result"] == result
            assert execution["acceptance"].get("requested") == decision
        raw_dispatch, = [event["data"] for event in instance.thread_events(worker)
                         if event["type"] == "client/turn/requested"]
        assert raw_dispatch["source"] == "spawn" and raw_dispatch["originPluginId"] == "openspec-loop"
        assert raw_dispatch["requestId"] == execution["completion"]["requestId"]
        without_brief(raw_dispatch)
        boundary, = [row for row in packaged_boundaries(root)
                     if row["action"] == "spawn-request" and row["metadata"]["runId"] == run_id]
        assert boundary["briefExcluded"] is True
        observed, = [row for row in fixture_events(root)
                     if row["action"] == "prepared-clearance" and row["runId"] == run_id]
        without_brief(observed)
        assert observed["briefExact"] == (phase != "Apply")
        observed_answers = [{key: entry[key] for key in ("id", "answer", "source", "operation")} for entry in observed["clearance"]["answers"]]
        assert observed_answers == answers
        accepted = {entry["attempt"]: entry for entry in observed["clearance"]["accepted"]}
        for earlier_attempt, earlier_result, earlier_decision in prior:
            assert accepted[earlier_attempt]["result"] == earlier_result
            assert accepted[earlier_attempt].get("requested") == earlier_decision
        if result is not None:
            prior.append((report["attempt"], result, decision))
        return report

    first = complete(launch, "Review", "iterate", finding)
    revision = loop("advance", first["runId"])
    before = revision
    for index, direction in enumerate(directions):
        decision = complete(before, "Revise" if index == 0 else "Review", "escalate", escalation, request)
        assert decision["decision"]["evidence"] == request["evidence"]
        view = rpc(bb, root, "loopDeliveryView", dict(ownerThreadId=owner, handoffId=handoff,
                                                    runId=decision["runId"]))["delivery"]
        without_brief(view)
        assert view["selected"]["runId"] == decision["runId"]
        assert not any(text in json.dumps(view) for text in [request["question"], request["evidence"], *directions])
        decision_id = decision["decision"]["id"]
        assert decision["governingDecisions"] == [decision_id]
        pending = decision["decisions"][-1]
        assert pending["state"] == "unanswered" and pending["required"] == "human"
        assert pending["origin"] == "worker" and pending["call"] == decision["execution"]["callId"]
        assert loop("answer", handoff, decision["attempt"], decision_id,
                    "--source", "human", "--answer", direction) == {"accepted": True}
        answers.append(dict(id=decision_id, answer=direction, source="human", operation="revise"))
        if index == 0:
            held = loop("advance", decision["runId"])
            assert held["runId"] == decision["runId"] and held["decision"]["answer"] == direction
            instance.restart()
            reloaded = loop("status", decision["runId"])
            assert reloaded["decision"] == held["decision"]
            assert reloaded["execution"]["acceptance"] == held["execution"]["acceptance"]
        revision = loop("resume", decision["runId"], "--attempt", decision["attempt"],
                        "--decision", decision_id, "--operation", "revise")
        assert revision["execution"]["predecessor"] == decision["runId"]
        revised = complete(revision, "Revise", "next")
        assert not revised["governingDecisions"]
        assert [{key: entry[key] for key in answers[0]} for entry in revised["decisions"]] == answers
        assert all(entry["state"] == "delivered" for entry in revised["decisions"])
        assert revised["decisions"][-1]["delivered"]["call"] == revised["execution"]["callId"]
        before = loop("advance", revised["runId"])

    clean = complete(before, "Review", "next")
    complete(loop("advance", clean["runId"]), "Apply", "escalate")
    for path, addition in omitted.items():
        revised = (change / path).read_text()
        assert addition in revised and initial[path].replace("Guest", "Neighbor").strip() in revised
        assert "Guest" not in revised and "Visitor" not in revised
    for output in fixture_events(root) + packaged_boundaries(root) + instance.thread_events(owner):
        without_brief(output)
    stages = [row["phase"] for row in instance.loop_attempts(owner, handoff)]
    assert stages == ["Review", "Revise", "Revise", "Review", "Revise", "Review", "Apply"], stages
    return {"phases": stages, "orderedAnswers": len(answers), "restarted": True,
            "omittedCriterionRestored": True, "latestDirectionApplied": True, "briefBoundary": "passed"}


def direct_delivery(instance, context, case):
    root, bb = instance.root, instance.bb
    (root / "direct-delivery").touch()
    (root / "defer-archive-inspection").touch()
    (root / "drop-response").touch()
    (root / "check-retired-observe").touch()
    if case in ("conflict", "stop"):
        (root / "pause-after-helper").touch()
    receipt = bb("openspec-loop", "start", "show-greeting", context=context)
    handoff = receipt["handoff"]
    live = lambda: any(row.get("action") == "live-archive" for row in fixture_events(root))
    until(live, timeout=110)
    archived = next((instance.checkout / "openspec/changes/archive").glob("*-show-greeting"))
    if case == "conflict":
        shutil.copytree(archived, instance.checkout / "openspec/changes/show-greeting")
    if case == "stop":
        stopped = bb("openspec-loop", "stop", handoff, context=context)
        assert not stopped["checkoutReleased"], stopped
    expected, = [attempt for attempt in instance.loop_attempts(context["BB_THREAD_ID"], handoff)
                 if attempt["phase"] == "Archive"]
    archive = expected["runId"]
    deadline = time.monotonic() + 45
    (root / "pause-after-helper").unlink(missing_ok=True)
    # Wait for the worker's exact terminal BB turn before inspecting the intent.
    def archive_ended():
        time_left(deadline)
        rows = instance.thread_events(expected["workerId"], deadline)
        requests = [row["data"]["requestId"] for row in rows if row["type"] == "client/turn/requested"
                    and row["data"].get("source") == "spawn" and row["data"].get("originPluginId") == "openspec-loop"]
        accepted = [row["scope"]["turnId"] for row in rows if row["type"] == "turn/input/accepted"
                    and row["data"].get("clientRequestId") in requests]
        return any(row["type"] == "turn/completed" and row["scope"].get("turnId") in accepted for row in rows)

    until(archive_ended, timeout=time_left(deadline))

    def owner_status(end):
        return bounded_cli(bb, end, "openspec-loop", "status", archive, context=context)

    status = archive_closeout(owner_status, expected, deadline)
    assert status["disposition"] == ("inspection" if case == "conflict" else "confirmed-archive"), status
    assert status["checkoutReleased"] == (case != "conflict"), status
    repeated = archive_closeout(owner_status, status["execution"], deadline)
    assert repeated["runId"] == status["runId"] and repeated["disposition"] == status["disposition"], repeated
    database = root / "instance/plugins/openspec-loop/data.db"
    with contextlib.closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=5)) as db:
        saved = json.loads(db.execute("SELECT body FROM workflow_handoffs WHERE id=?", (handoff,)).fetchone()[0])
        holds = db.execute("SELECT root, intent FROM workflow_archive_holds WHERE handoff=?", (handoff,)).fetchall()
    assert bool(saved.get("closed")) == status["checkoutReleased"]
    assert holds == ([(str(instance.checkout), saved["intent"]["id"])] if case == "conflict" else [])
    trace = fixture_events(root)
    native, = [row for row in trace if row.get("action") == "native-invocation"]
    assert native["pid"] == saved["nativePid"] and native["distribution"] == "standalone"
    invocations = 1
    stages = ["Review", "Apply", "Verify", "Archive"]
    assert [row["stage"] for row in trace if row.get("action") == "cleared"] == stages, trace
    created = [row for row in packaged_boundaries(root) if row["action"] == "spawn-created"]
    assert [row["phase"] for row in created] == stages
    predecessor = None
    for row in created:
        run_id = row["metadata"]["runId"]
        receipt = bb("openspec-loop", "status", run_id, context=context)
        execution = receipt["execution"]
        assert execution["predecessor"] == predecessor and execution["workerId"] == row["worker"]
        dispatch, = [e["data"] for e in instance.thread_events(row["worker"])
                     if e["type"] == "client/turn/requested"]
        assert dispatch["source"] == "spawn" and dispatch["originPluginId"] == "openspec-loop"
        assert dispatch["requestId"] == execution["completion"]["requestId"]
        predecessor = run_id
    assert predecessor == status["runId"]
    retired, = [row for row in trace if row["action"] == "retired-observe-rejected"]
    assert retired["runId"] == status["runId"]
    assert not any(row["action"] == "phase-result-submitted" and row.get("stage") == "Archive" for row in trace)
    assert not status["execution"].get("acceptance")
    if case != "stop":
        dropped, = [row for row in trace if row["action"] == "archive-reply-dropped"]
        assert dropped["runId"] == status["runId"]
    return {"case": case, "disposition": status["disposition"], "checkoutReleased": status["checkoutReleased"],
            "nativeInvocations": invocations}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", choices=("review", "lost-admission", "matching", "conflict", "stop"), default="review")
    case = parser.parse_args(argv).case
    cleanup = {}
    root = None
    try:
        with tempfile.TemporaryDirectory(prefix="loop-review-") as temporary:
            root = Path(temporary)
            result = run(root, case, cleanup)
    except Exception as error:
        # CLI errors and failed assertions can contain entire private receipts.
        if root is not None:
            cleanup.setdefault("workersStopped", None)
            with contextlib.suppress(OSError, WaitTimeout, subprocess.SubprocessError):
                cleanup["workersStopped"] = disposable_workers_stopped(root)
        category = "timeout" if isinstance(error, (WaitTimeout, TimeoutError, subprocess.TimeoutExpired)) else (
            "assertion" if isinstance(error, AssertionError) else "command")
        cleanup["temporaryRootRemoved"] = root is None or not root.exists()
        failure = dict(case=case, status="failed", category=category, cleanup=cleanup_details(cleanup))
        if isinstance(error, WebDriverError):
            failure["webDriverCode"] = error.code
        print(json.dumps(failure))
        return 1
    print(json.dumps({**result, "temporaryRootRemoved": not root.exists()}))
    return 0


if __name__ == "__main__":
    stop_on_signals()
    raise SystemExit(main())
