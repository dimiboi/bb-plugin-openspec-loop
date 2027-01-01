"""Prove recovery across BB restarts on disposable packaged BB with a scripted, passive parent.

Each case records BB events, the Loop journal, parent notices and worker launches before it issues any command
that can reconcile a handoff. The driver then acts as the owning parent with explicit commands.
"""
import argparse
import contextlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

from bb_test_instance import (REPO, DisposableBB, WaitTimeout, copy_package, disposable_workers_stopped, fixture_events,
                              packaged_boundaries, packaged_observer, qualify_stock_guard, stop_on_signals, until)
from bb_trial import cleanup_details, configure_greeting_fixture, seed
from bb_scripted_delivery import fixture_notice

CASES = ("callback-loss", "callback-control", "review-control", "interrupted-review", "owner-stop")
PHASES = ["Review", "Apply", "Verify", "Archive"]


class Blocked(AssertionError):
    """Recovery was refused. The message names the missing proof."""


def phases_launched(root):
    return [e["phase"] for e in packaged_boundaries(root) if e["action"] == "spawn-created"]


def notices(instance, owner, run=None):
    return [e for e in instance.thread_events(owner) if fixture_notice(e, run)]


def attempts(instance, owner):
    return instance.loop_attempts(owner)


def record(instance, owner):
    found, = instance.loop_records(owner)
    return found


def saved(instance, owner, run):
    return next(a for a in attempts(instance, owner) if a["runId"] == run)


def worker_turns(instance, worker):
    rows = instance.thread_events(worker)
    requests = [e["data"]["requestId"] for e in rows if e["type"] == "client/turn/requested"
                and e["data"].get("source") == "spawn" and e["data"].get("originPluginId") == "openspec-loop"]
    accepted = [e["scope"]["turnId"] for e in rows if e["type"] == "turn/input/accepted"
                and e["data"].get("clientRequestId") in requests]
    return rows, [e for e in rows if e["type"] == "turn/completed" and e["scope"].get("turnId") in accepted]


def fixture(instance, action, **match):
    return [e for e in fixture_events(instance.root) if e["action"] == action
            and all(e.get(key) == value for key, value in match.items())]


def start_parent(instance):
    bb, root = instance.bb, instance.root
    parent = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
                "--machine", instance.machine["id"], "--provider", "acp-loop-fixture", "--model", "fixture",
                "--prompt", "Ready")
    owner = parent.get("thread", parent)["id"]
    (root / "owner").write_text(owner)
    context = {"BB_THREAD_ID": owner}
    bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s", context=context)
    return owner, context


def explicit(instance, context, *args):
    return instance.bb("openspec-loop", *args, context=context)


def finish(instance, owner, context, handoff, *, expected_notices, triggers, notice_states, launches=PHASES):
    """Follow the recorded delivery to its Archive notice. Confirm it as the owning parent and check the counts."""
    root = instance.root
    until(lambda: len(phases_launched(root)) == len(launches), timeout=120)
    archive = until(lambda: next((a for a in attempts(instance, owner) if a["phase"] == "Archive"
                                  and a.get("completion")), None), timeout=120)
    until(lambda: notices(instance, owner, archive["runId"]), timeout=60)
    status = explicit(instance, context, "advance", archive["runId"])
    assert status["disposition"] == "confirmed-archive" and status["checkoutReleased"] is True, status
    rows = attempts(instance, owner)
    assert [a["phase"] for a in rows] == launches, [a["phase"] for a in rows]
    assert phases_launched(root) == launches
    assert len({a["workerId"] for a in rows}) == len(rows)
    assert [a["trigger"] for a in rows] == triggers, [a["trigger"] for a in rows]
    assert [a.get("notice", {}).get("state") for a in rows] == notice_states, [a.get("notice") for a in rows]
    assert len(fixture(instance, "native-invocation")) == 1
    assert len([n for n in notices(instance, owner)]) == expected_notices
    closed = record(instance, owner)
    assert closed.get("closed") and closed.get("outcome")
    assert not (instance.checkout / "openspec/changes/show-greeting").exists()
    return rows


def arm(instance, *names):
    for name in names:
        (instance.root / name).touch()


def start_delivery(instance, context, grant=True):
    receipt = explicit(instance, context, "start", "show-greeting", *(["--continue-phases"] if grant else []))
    return receipt["handoff"], receipt["runId"]


def gap_facts(instance, owner, run, worker):
    """The passive observation: BB saved success and acceptance, and Loop has no completion or notice."""
    rows, ended = worker_turns(instance, worker)
    assert len(ended) == 1 and ended[0]["data"]["status"] == "completed", ended
    entry = saved(instance, owner, run)
    assert not entry.get("completion") and not entry.get("notice"), entry
    assert any(a["run"] == run for a in record(instance, owner).get("acceptances", []))
    assert not notices(instance, owner)
    assert phases_launched(instance.root) == ["Review"]
    return ended[0]


def callback_loss(instance, context, owner, forced, delay_notice=False):
    root = instance.root
    arm(instance, "hold-callback", "hold-notice", *(["delay-notice"] if delay_notice else []))
    handoff, run = start_delivery(instance, context)
    first = until(lambda: next((a for a in attempts(instance, owner) if a["runId"] == run and a["workerId"]), None), timeout=30)
    worker = first["workerId"]
    # The driver reads BB and the journal directly until the worker's success is saved. It issues no Loop command.
    until(lambda: fixture(instance, "callback-armed", runId=run), timeout=45)
    until(lambda: (root / "sdk-read-paused").exists(), timeout=30)
    ended = gap_facts(instance, owner, run, worker)
    instance.stop_server(forced=forced)
    # The gap survives the shutdown. No process remained to record it.
    journal = saved(instance, owner, run)
    assert not journal.get("completion") and not journal.get("notice"), journal
    assert phases_launched(root) == ["Review"]
    instance.start_server()
    recovered = until(lambda: next((a for a in attempts(instance, owner) if a["runId"] == run and a.get("completion")), None),
                      timeout=45)
    assert recovered["completion"]["kind"] == "completed"
    assert recovered["completion"]["requestId"] == ended["data"].get("requestId", recovered["completion"]["requestId"])
    assert recovered["completion"]["turnId"] == ended["scope"]["turnId"]
    sent = until(lambda: next((a for a in attempts(instance, owner) if a["runId"] == run
                               and a.get("notice", {}).get("state") == "sent"), None), timeout=30)
    # BB acknowledges the tell before the passive parent runs its turn, so wait for the parent to observe the notice.
    if delay_notice:
        assert not fixture(instance, "notice-held", runId=run), "the parent handled the notice before the barrier"
        (root / "delay-notice").unlink()
    until(lambda: fixture(instance, "notice-held", runId=run), timeout=30)
    # Before any command: one notice, held checkout, no successor, and the grant neither used nor revoked.
    assert len(notices(instance, owner, run)) == 1 and len(notices(instance, owner)) == 1
    assert fixture(instance, "notice-held", runId=run) and not fixture(instance, "loop-review-notice")
    assert phases_launched(root) == ["Review"] and len(attempts(instance, owner)) == 1
    journal = record(instance, owner)
    assert not journal.get("closed") and not journal.get("delegationRevoked") and journal["request"]["continuePhases"]
    assert sent["completion"]["at"] <= sent["notice"]["at"]
    (root / "hold-notice").unlink()
    advanced = explicit(instance, context, "advance", run)
    assert advanced["phase"] == "Apply"
    return finish(instance, owner, context, handoff, expected_notices=2,
                  triggers=["start", "advance", "delegated", "delegated"],
                  notice_states=["sent", "delegated", "delegated", "sent"]) and dict(
        restarted="server-forced" if forced else "server-orderly", recoveredOnLoad=True, notices=2)


def control(instance, context, owner, pause):
    root = instance.root
    arm(instance, "hold-callback" if pause == "callback" else "pause-first")
    handoff, run = start_delivery(instance, context)
    first = until(lambda: next((a for a in attempts(instance, owner) if a["runId"] == run and a["workerId"]), None), timeout=30)
    if pause == "callback":
        until(lambda: (root / "sdk-read-paused").exists(), timeout=45)
        gap_facts(instance, owner, run, first["workerId"])
        (root / "sdk-read-paused").unlink()
    else:
        until(lambda: fixture(instance, "paused", runId=run), timeout=45)
        assert phases_launched(root) == ["Review"] and not saved(instance, owner, run).get("completion")
        (root / "pause-first").unlink()
    finish(instance, owner, context, handoff, expected_notices=1,
           triggers=["start", "delegated", "delegated", "delegated"],
           notice_states=["delegated", "delegated", "delegated", "sent"])
    return dict(released=pause, launches=4, delegatedTransitions=3, notices=1)


def reproduce_resume(instance, context, owner):
    """Observation only, for a baseline package. Report what BB left behind and whether resume is refused."""
    root = instance.root
    arm(instance, "pause-first")
    handoff, run = start_delivery(instance, context)
    until(lambda: fixture(instance, "paused", runId=run), timeout=45)
    worker = saved(instance, owner, run)["workerId"]
    instance.restart()
    interrupted = until(lambda: next((a for a in attempts(instance, owner) if a["runId"] == run and a.get("completion")), None),
                        timeout=60)
    (root / "pause-first").unlink()
    state = instance.bb("thread", "show", worker)
    thread = state.get("thread", state)
    observed = dict(completion=interrupted["completion"]["kind"], restartAttributed=bool(interrupted["completion"].get("restart")),
                    worker=[thread.get("status"), thread.get("runtime", {}).get("displayStatus")],
                    delegationRevoked=bool(record(instance, owner).get("delegationRevoked")))
    try:
        explicit(instance, context, "resume", run)
        observed["resume"] = "accepted"
    except RuntimeError as error:
        observed["resume"] = "refused"
        observed["refusal"] = str(error)[-240:].replace(str(run), "<run>")
    observed["launches"] = len(phases_launched(root))
    return observed


def interrupted_review(instance, context, owner):
    root = instance.root
    arm(instance, "pause-first", "hold-notice")
    handoff, run = start_delivery(instance, context)
    until(lambda: fixture(instance, "paused", runId=run), timeout=45)
    worker = saved(instance, owner, run)["workerId"]
    assert phases_launched(root) == ["Review"] and not saved(instance, owner, run).get("completion")
    instance.restart()
    interrupted = until(lambda: next((a for a in attempts(instance, owner) if a["runId"] == run and a.get("completion")), None),
                        timeout=60)
    completion = interrupted["completion"]
    assert completion["kind"] == "interrupted" and completion.get("restart"), completion
    until(lambda: saved(instance, owner, run).get("notice", {}).get("state") == "sent", timeout=30)
    journal = record(instance, owner)
    assert len(notices(instance, owner, run)) == 1 and not journal.get("closed")
    assert not journal.get("delegationRevoked") and journal["request"]["continuePhases"]
    assert phases_launched(root) == ["Review"] and len(attempts(instance, owner)) == 1
    history = instance.thread_events(worker)
    reasons = [e["data"]["reason"] for e in history if e["type"] == "system/thread/interrupted"]
    assert reasons and set(reasons) <= {"server-restarted", "host-daemon-restarted"}, reasons
    # Record the actual retirement and retry evidence that BB left, which resume must re-verify on its own.
    until(lambda: saved(instance, owner, run).get("cleanup", {}).get("state") == "archived", timeout=30)
    failures = [e for e in history if e["type"] == "system/error" and e["data"].get("code") == "thread_command_failed"]
    requests = [e for e in history if e["type"] == "client/turn/requested"]
    assert len(requests) == 1, "BB queued a restart continuation for the worker"
    (root / "pause-first").unlink()
    (root / "hold-notice").unlink()
    try:
        resumed = explicit(instance, context, "resume", run)
    except RuntimeError as error:
        raise Blocked("Resume was refused after the restart: " + str(error)[-700:]) from error
    assert resumed["phase"] == "Review" and resumed["execution"]["trigger"] == "resume"
    assert resumed["execution"]["continuePhases"] is True
    finish(instance, owner, context, handoff, expected_notices=2,
           triggers=["start", "resume", "delegated", "delegated", "delegated"],
           notice_states=["sent", "delegated", "delegated", "delegated", "sent"],
           launches=["Review", "Review", "Apply", "Verify", "Archive"])
    return dict(restart=sorted(set(reasons)), suspendedThenResumed=True, launches=5, notices=2,
                retirement="archived", commandFailures=len(failures), requests=len(requests))


def owner_stop(instance, context, owner):
    root = instance.root
    arm(instance, "pause-first", "hold-notice")
    handoff, run = start_delivery(instance, context)
    until(lambda: fixture(instance, "paused", runId=run), timeout=45)
    explicit(instance, context, "stop", handoff)
    stopped = until(lambda: next((a for a in attempts(instance, owner) if a["runId"] == run and a.get("completion")), None),
                    timeout=60)
    assert stopped["completion"]["kind"] in ("interrupted", "cancelled") and not stopped["completion"].get("restart")
    journal = record(instance, owner)
    assert journal.get("delegationRevoked") and journal.get("ownerStopped")
    assert phases_launched(root) == ["Review"] and not journal.get("closed")
    (root / "pause-first").unlink()
    (root / "hold-notice").unlink()
    resumed = explicit(instance, context, "resume", handoff)
    assert resumed["execution"]["continuePhases"] is False
    review = until(lambda: next((a for a in attempts(instance, owner) if a["runId"] == resumed["runId"]
                                 and a.get("completion")), None), timeout=60)
    assert review["completion"]["kind"] == "completed"
    # The fresh success delegates nothing. Progress continues only through explicit parent commands.
    time.sleep(12)
    assert phases_launched(root) == ["Review", "Review"], phases_launched(root)
    advanced = explicit(instance, context, "advance", review["runId"])
    assert advanced["phase"] == "Apply" and advanced["execution"]["trigger"] == "advance"
    return dict(revoked=True, parentDriven=True, launches=3)


def run(root, case, option, source=REPO, delay_notice=False, cleanup=None):
    instance = DisposableBB(root, source, enable_workflows=False, extra_env=packaged_observer(root))
    if cleanup is not None:  # Keep the teardown evidence when a case fails inside the instance.
        cleanup.update(instance.cleanup)
        instance.cleanup = cleanup
    seed(instance.checkout)
    with instance:
        configure_greeting_fixture(instance)
        qualify_stock_guard(instance)
        instance.bb("plugin", "install", str(copy_package(root, source)), "--yes")
        owner, context = start_parent(instance)
        try:
            if case == "callback-loss":
                evidence = callback_loss(instance, context, owner, forced=option == "forced", delay_notice=delay_notice)
            elif case in ("callback-control", "review-control"):
                evidence = control(instance, context, owner, "callback" if case == "callback-control" else "review")
            elif case == "interrupted-review":
                evidence = (reproduce_resume if option == "reproduce" else interrupted_review)(instance, context, owner)
            else:
                evidence = owner_stop(instance, context, owner)
        finally:
            for marker in ("pause-first", "hold-notice", "hold-callback", "delay-notice", "sdk-read-paused", "pause-sdk-read"):
                (root / marker).unlink(missing_ok=True)
    instance.cleanup["workersStopped"] = disposable_workers_stopped(root)
    assert instance.cleanup == {"portsClosed": True, "servicesStopped": True, "workersStopped": True}, instance.cleanup
    assert not any(e["action"] == "stock-attempt" for e in packaged_boundaries(root))
    return {**evidence, "case": case, "workflows": "disabled", "stockAttempts": 0, "cleanup": instance.cleanup}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", choices=CASES, required=True)
    parser.add_argument("--restart", choices=("orderly", "forced", "reproduce"), default="orderly",
                        help="How callback-loss stops the server. For interrupted-review, reproduce only observes")
    parser.add_argument("--delay-notice", action="store_true",
                        help="callback-loss: hold the parent's handling of the notice until the driver has seen it unhandled")
    parser.add_argument("--source", type=Path, default=REPO, help="Loop package source to install")
    args = parser.parse_args(argv)
    cleanup, root = {}, None
    try:
        with tempfile.TemporaryDirectory(prefix="loop-restart-") as temporary:
            root = Path(temporary)
            result = run(root, args.case, args.restart, args.source, args.delay_notice, cleanup)
    except Exception as error:
        if root is not None:
            cleanup.setdefault("workersStopped", None)
            with contextlib.suppress(OSError, WaitTimeout, subprocess.SubprocessError):
                cleanup["workersStopped"] = disposable_workers_stopped(root)
        category = "blocked" if isinstance(error, Blocked) else "timeout" if isinstance(
            error, (WaitTimeout, TimeoutError, subprocess.TimeoutExpired)) else (
            "assertion" if isinstance(error, AssertionError) else "command")
        where = error.__traceback__
        while where and where.tb_next:
            where = where.tb_next
        detail = (str(error) or f"assertion at line {where.tb_lineno}")[:900] if isinstance(error, (Blocked, AssertionError)) else (
            str(error)[-900:] if os.environ.get("LOOP_TRIAL_DEBUG") else getattr(error, "operation", None))
        cleanup["temporaryRootRemoved"] = root is None or not root.exists()
        print(json.dumps(dict(case=args.case, status="failed", category=category, detail=detail,
                              cleanup=cleanup_details(cleanup))))
        return 1
    print(json.dumps({**result, "temporaryRootRemoved": not root.exists()}))
    return 0


if __name__ == "__main__":
    stop_on_signals()
    raise SystemExit(main())
