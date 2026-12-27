"""Exercise Loop phase execution and Archive recovery on disposable packaged BB."""
import argparse
import contextlib
import json
from pathlib import Path
import shutil
import sqlite3
import tempfile
import time

from bb_test_instance import (DisposableBB, WaitTimeout, archive_closeout, bounded_cli, copy_package,
                              disposable_workers_stopped, fixture_events, packaged_boundaries, packaged_observer,
                              qualify_stock_guard, stop_on_signals, time_left, until)
from bb_trial import configure_greeting_fixture, seed


def milestone_package(root):
    package = copy_package(root)
    sources = package / "src"
    assert not (sources / "stock.ts").exists()
    assert not (sources / "workflow.ts").exists()
    for source in [package / "server.ts", *sources.rglob("*.ts")]:
        assert "/api/v1/plugins/workflows/cli" not in source.read_text(), source
    return package


def run(root, case="review"):
    instance = DisposableBB(root, enable_workflows=False, extra_env=packaged_observer(root))
    seed(instance.checkout)
    with instance:
        bb = instance.bb
        configure_greeting_fixture(instance)
        qualify_stock_guard(instance)
        package = milestone_package(root)
        bb("plugin", "install", str(package), "--yes")
        parent = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
                    "--machine", instance.machine["id"], "--provider", "acp-loop-fixture", "--model", "fixture",
                    "--prompt", "Ready")
        owner = parent.get("thread", parent)["id"]
        (root / "owner").write_text(owner)
        context = {"BB_THREAD_ID": owner}
        bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s", context=context)
        environment = bb("thread", "show", owner)["environment"]["id"]
        if case != "review":
            evidence = direct_delivery(instance, context, case)
        else:
            evidence = review_only(instance, context, environment)
    instance.cleanup["workersStopped"] = disposable_workers_stopped(root)
    assert instance.cleanup == {"portsClosed": True, "servicesStopped": True, "workersStopped": True}, instance.cleanup
    assert not any(e["action"] == "stock-attempt" for e in packaged_boundaries(root))
    return {**evidence, "workflows": "disabled", "stockAttempts": 0, "cleanup": instance.cleanup}


def review_only(instance, context, environment):
    root, bb, owner = instance.root, instance.bb, context["BB_THREAD_ID"]
    (root / "pause-first").touch()
    launch = bb("openspec-loop", "start", "show-greeting", context=context)
    run_id = launch["runId"]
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
    try:
        until(lambda: any(row.get("action") == "loop-review-notice" and row.get("runId") == run_id
                          for row in fixture_events(root)), timeout=25)
    except WaitTimeout as error:
        requests = [event for event in instance.thread_events(owner) if event["type"] in
                    ("client/turn/requested", "client/turn/rejected", "turn/input/accepted", "turn/completed")]
        trace = [{"type": event["type"], "data": {key: event["data"][key] for key in
                  ("originPluginId", "requestId", "clientRequestId", "status", "reason", "input") if key in event["data"]}}
                 for event in requests]
        raise AssertionError(f"Parent did not act on the completion notice. Turn evidence: {trace}") from error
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
    return {"review": "accepted", "parentNotice": "sent"}

def direct_delivery(instance, context, case):
    root, bb = instance.root, instance.bb
    (root / "direct-delivery").touch()
    (root / "defer-archive-inspection").touch()
    (root / "drop-response").touch()
    if case in ("conflict", "stop"):
        (root / "pause-observe").touch()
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
    (root / "pause-observe").unlink(missing_ok=True)
    # A live worker is a hard blocker. Observe the worker's terminal BB turn
    # before the first explicit resume of the already recorded native intent.
    def archive_ended():
        time_left(deadline)
        rows = instance.thread_events(expected["workerId"], deadline)
        requests = [row["data"]["requestId"] for row in rows if row["type"] == "client/turn/requested"
                    and row["data"].get("source") == "spawn" and row["data"].get("originPluginId") == "openspec-loop"]
        accepted = [row["scope"]["turnId"] for row in rows if row["type"] == "turn/input/accepted"
                    and row["data"].get("clientRequestId") in requests]
        return any(row["type"] == "turn/completed" and row["scope"].get("turnId") in accepted for row in rows)

    until(archive_ended, timeout=time_left(deadline))

    def resume(end):
        return bounded_cli(bb, end, "openspec-loop", "resume", archive, context=context)

    status = archive_closeout(resume, expected, deadline)
    assert status["disposition"] == ("inspection" if case == "conflict" else "confirmed-archive"), status
    assert status["checkoutReleased"] == (case != "conflict"), status
    repeated = archive_closeout(resume, status["execution"], deadline)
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
    assert not any(row["action"] == "observation" for row in trace)
    if case != "stop":
        dropped, = [row for row in trace if row["action"] == "archive-reply-dropped"]
        assert dropped["runId"] == status["runId"]
    return {"case": case, "disposition": status["disposition"], "checkoutReleased": status["checkoutReleased"],
            "nativeInvocations": invocations}


if __name__ == "__main__":
    stop_on_signals()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", choices=("review", "matching", "conflict", "stop"), default="review")
    case = parser.parse_args().case
    with tempfile.TemporaryDirectory(prefix="loop-review-") as temporary:
        result = run(Path(temporary), case)
    print(json.dumps({**result, "temporaryRootRemoved": not Path(temporary).exists()}))
