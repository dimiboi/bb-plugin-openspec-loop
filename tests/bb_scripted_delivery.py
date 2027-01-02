"""Bounded observation of the deterministic parent. Observe command and delegated dispatch separately."""
import contextlib
import hashlib
import json
import re
import sqlite3
import subprocess
import time
from urllib.error import URLError

from bb_live_probe import accepted_notice, completion_notices, original_notice_request, starting_notice
from bb_test_instance import WaitTimeout, fixture_event_prefix, packaged_boundaries


class DeliveryFailure(RuntimeError):
    def __init__(self, category, *, resume_binding=None):
        super().__init__(category)
        self.category = category
        self.resume_binding = resume_binding


def remaining(deadline):
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise DeliveryFailure("timeout")
    return min(seconds, 55)


def presence(value):
    return "observed" if value else "absent"


def fixture_notice(event, run_id=None):
    """Check the deterministic fixture payload after checking BB origin."""
    data = event.get("data", {})
    inputs = data.get("input", [])
    run = re.escape(run_id) if run_id else r"loop_[\w-]+"
    pattern = rf"^OpenSpec Loop (Review|Revise|Apply|Verify|Archive) run {run} ended \(\w+\)\."
    return (original_notice_request(event) and len(inputs) == 1
            and inputs[0].get("visibility") == "agent-only" and inputs[0].get("type") == "text"
            and bool(re.match(pattern, inputs[0].get("text", ""))))


def hold_request(events, attempt):
    """Match only the separate saved hold receipt to the exact BB tell."""
    saved = attempt.get("holdNotice", {})
    if saved.get("state") != "sent" or type(saved.get("messageSequence")) is not int:
        return None
    requests = [e for e in events if e.get("seq") == saved["messageSequence"]]
    if len(requests) != 1 or not original_notice_request(requests[0]):
        return None
    request, = requests
    parts = request["data"].get("input", [])
    prefix = f"OpenSpec Loop {attempt['phase']} run {attempt['runId']} has no verified worker. Checkout held."
    if (len(parts) == 1 and parts[0].get("type") == "text" and parts[0].get("visibility") == "agent-only"
            and parts[0].get("text", "").startswith(prefix) and request["createdAt"] >= saved["at"]
            and not any(e["type"] == "client/turn/rejected" and e["data"].get("requestId") ==
                        request["data"].get("requestId") for e in events)):
        return request


def assistant_messages(events):
    # BB persists one completed item per assistant message, independently of streaming chunks.
    return [event for event in events if event["type"] == "item/completed"
            and event["data"]["item"]["type"] == "agentMessage"]


def directive(handoff):
    return '::openspec-loop-preview{handoff="' + handoff + '"}'


COUNT_FIELDS = ("receivedDirectives", "assistantMessages", "assistantDirectives", "renderedPreviews",
                "finalDispositions", "fixtureReports", "advanceReceipts", "advanceFailures",
                "settlementRechecks", "injectedReports", "injectedAdvances", "ownerResumes",
                "acceptedNotices", "parentWakeUps", "workerTurns", "interventionCount", "parentResolutions",
                "scriptedOwnerInputs", "injectedNoticeInputs", "humanInputs", "nativeInteractions",
                "continuationGrants", "grantRenewals", "savedOutcomes", "delegatedTransitions",
                "parentTransitions", "workerLaunches", "omittedNotices", "noticeAttempts",
                "nativeInvocations", "archiveReleases", "parentCloseouts", "decisions", "approvals",
                "holdReceipts", "workerlessHolds")


def safe_counts(values):
    result = dict.fromkeys(COUNT_FIELDS, "unavailable")
    if isinstance(values, dict):
        for key in COUNT_FIELDS:
            n = values.get(key)
            if type(n) is int and n >= 0:
                result[key] = n
    return result


def delivery_counts(trace, parent, handoff, history=None):
    """Count complete independent sources only. CLI and ACP never witness rendering."""
    counts = safe_counts({})
    if trace is not None and parent and handoff:
        rows = [e for e in trace if e.get("thread") == parent and e.get("handoff") == handoff]
        advances = [e for e in rows if e["action"] in ("advance-receipt", "advance-failure")]
        ordinary = [e for e in rows if not e.get("injected")]
        counts.update(receivedDirectives=sum("previewDirective" in e.get("receipt", e) for e in rows
                           if e["action"] in ("start-receipt", "advance-receipt", "resume-receipt")),
                      fixtureReports=sum(e["action"] == "parent-report" for e in ordinary),
                      advanceReceipts=sum(e["action"] == "advance-receipt" for e in ordinary),
                      advanceFailures=sum(e["action"] == "advance-failure" for e in ordinary),
                      settlementRechecks=sum(not e["injected"] and e["batch"] > 0 for e in advances),
                      injectedReports=sum(e["action"] == "parent-report" and e.get("injected") is True for e in rows),
                      injectedAdvances=sum(e["injected"] for e in advances),
                      ownerResumes=sum(e["action"] == "resume-receipt" and e.get("source") == "human" for e in ordinary))
    if history and any(e["type"] == "turn/completed" for e in history):
        messages = assistant_messages(history)
        texts = [e["data"]["item"].get("text") for e in messages]
        started = [e for e in history if e["type"] == "item/started" and e["data"]["item"]["type"] == "agentMessage"]
        if len(started) <= len(messages) and all(isinstance(text, str) for text in texts):
            counts.update(assistantMessages=len(texts),
                          assistantDirectives=sum(t.count("::openspec-loop-preview") for t in texts),
                          finalDispositions=texts.count("Archive confirmed. Checkout released."))
    return counts


def verify_uncertain_apply(driver):
    """Prove the failed attachment, parent handoff and durable claim without retrying dispatch."""
    from bb_test_instance import fixture_events, until
    from bb_trial_evidence import observed_widget, phase_observation
    from bb_scripted_revision import saved_acceptance
    instance, parent = driver.instance, driver.parent
    review, held = driver.launch_binding
    run = held["runId"]
    assert review["phase"] == "Review" and review["runId"] == driver.submitted_run
    assert review["trigger"] == "start" and review["continuePhases"] and review["completion"]["kind"] == "completed"
    assert held["phase"] == "Apply" and held["predecessor"] == review["runId"]
    assert held["state"] == "held" and held["launchHeld"] and held["dispatchedAt"] >= review["completion"]["at"]
    assert not held.get("acknowledgedWorker") and not held.get("attachment") and not held.get("completion")
    assert "Fixture lost the successful BB spawn reply" in held["diagnostic"]
    phase_observation(instance, review)
    driver.wait_name = "parent-idle"
    ctx = {"BB_THREAD_ID": parent}
    instance.bb("thread", "wait", parent, "--status", "idle", "--timeout", "30s", context=ctx,
                timeout=remaining(driver.deadline))
    driver.wait_name = "apply-clearance"
    until(lambda: any(e["action"] == "waiting" and e.get("runId") == run for e in fixture_events(instance.root)),
          timeout=remaining(driver.deadline))
    driver.wait_name = "restart"
    instance.restart()
    status = instance.bb("openspec-loop", "status", run, context=ctx, timeout=remaining(driver.deadline))
    driver.wait_name = "assertions"
    record, = instance.loop_records(parent)
    first, current = instance.loop_attempts(parent, driver.handoff)
    assert record["id"] == driver.handoff and record["request"]["continuePhases"] is True
    assert first["runId"] == review["runId"] and saved_acceptance(record, first)["result"]["destination"] == "next"
    assert not any(record.get(k) for k in ("closed", "intent", "outcome", "boundRunId"))
    assert current["runId"] == run and not current["workerId"] and not current.get("completion")
    trace = fixture_events(instance.root)
    report, = [e for e in trace if e["action"] == "parent-report"]
    assert report["failure"] == "launch-held" and report["thread"] == parent and report["notification"] == run
    for receipt in (report, status):
        assert receipt["runId"] == run and receipt["handoff"] == driver.handoff and receipt["checkoutReleased"] is False
        execution = receipt["execution"]
        assert execution["current"] and not execution.get("workerId") and not execution["canStop"]
        assert all(execution[k] == held[k] == current[k] for k in
                   ("runId", "attempt", "callId", "predecessor", "ownerThreadId", "handoffId", "phase", "trigger", "state"))
    history = instance.thread_events(parent, deadline=driver.deadline)
    request = hold_request(history, current)
    assert request and [e for e in history if original_notice_request(e)] == [request]
    match = accepted_notice(history, request)
    assert match and match["end"] and not current.get("notice")
    reply, = [e for e in assistant_messages(history) if match["accepted"]["seq"] < e["seq"] < match["end"]["seq"]
              and e["scope"]["turnId"] == match["start"]["scope"]["turnId"]
              and hashlib.sha256(e["data"]["item"]["text"].encode()).hexdigest() == report["replyDigest"]]
    assert reply["data"]["item"]["text"] == "Apply has no verified worker. Checkout held."
    events = packaged_boundaries(instance.root)
    assert [e["phase"] for e in events if e["action"] == "spawn-request"] == ["Review", "Apply"]
    original, created = [e for e in events if e["action"] == "spawn-created"]
    dropped, = [e for e in events if e["action"] == "spawn-reply-dropped"]
    assert original["worker"] == first["workerId"] != created["worker"]
    assert any(e["action"] == "waiting" and e["thread"] == created["worker"] and e.get("runId") == run
               for e in trace)
    assert created["metadata"] == dropped["metadata"] == dict(loopWorker=1, handoffId=driver.handoff,
        attemptId=held["attempt"], callId=held["callId"], runId=run, ownerThreadId=parent)
    spawn, = [e["data"] for e in instance.thread_events(created["worker"], deadline=driver.deadline)
              if e["type"] == "client/turn/requested"]
    assert spawn["source"] == "spawn" and spawn["originPluginId"] == "openspec-loop"
    assert hashlib.sha256(spawn["input"][0]["text"].encode()).hexdigest() == held["promptDigest"]
    assert [e["runId"] for e in trace if e["action"] == "cleared"] == [first["runId"]]
    assert not any(e["action"] in ("advance-receipt", "advance-failure", "resume-receipt", "native-invocation",
                                   "helper-launch") for e in trace)
    counts = delivery_counts(trace, parent, driver.handoff, history)
    assert counts["receivedDirectives"] == counts["assistantDirectives"] == counts["fixtureReports"] == 1
    # A rendered trial also shows, after the restart and a reload, that the held Apply has no worker, link or Stop.
    driver.wait_name = "rendered-held"
    counts["renderedPreviews"] = observed_widget(instance, "held", [first, current])
    counts.update(continuationGrants=1, workerLaunches=2, savedOutcomes=1, holdReceipts=1, workerlessHolds=1,
                  acceptedNotices=0, nativeInvocations=0, archiveReleases=0, parentCloseouts=0, parentTransitions=0)
    driver.report["deliveryCounts"] = counts
    driver.report["scripted"].update(childDispatches=2, parentTurns=sum(e["type"] == "turn/started" for e in history),
        assertions=dict(exactWorkerlessHold=True, checkoutHeldAfterRestart=True, noRedispatch=True))
    driver.report.update(status="passed", milestone="uncertain-apply-held")


def scripted_transitions(instance, record, attempts, saved, trace, *, granted):
    """Call after phase_observation verifies each attempt against its actual worker history."""
    from bb_trial_evidence import delegated_edge
    assert record["request"].get("continuePhases", False) is granted and not record.get("delegationRevoked")
    assert attempts[0]["trigger"] == "start" and all(a["continuePhases"] is granted for a in attempts)
    events = packaged_boundaries(instance.root)
    requests = [e for e in events if e["action"] == "spawn-request"]
    created = [e for e in events if e["action"] == "spawn-created"]
    assert len(attempts) == len(requests) == len(created)
    delegated = set()
    for i, (attempt, request, worker) in enumerate(zip(attempts, requests, created)):
        assert request["metadata"] == worker["metadata"] == dict(loopWorker=1, handoffId=record["id"],
            attemptId=attempt["attempt"], callId=attempt["callId"], runId=attempt["runId"],
            ownerThreadId=record["owner"])
        assert request["phase"] == worker["phase"] == attempt["phase"]
        assert request["at"] >= attempt["dispatchedAt"] and worker["worker"] == attempt["workerId"]
        if not i:
            continue
        prior, entry = attempts[i - 1], saved[i - 1]
        run = prior["runId"]
        if entry["result"]["destination"] == "escalate":
            assert attempt["trigger"] == "resume"
            resume, = [e for e in trace if e["action"] == "resume-receipt" and e["predecessor"] == run]
            assert resume["startedAt"] <= attempt["reservedAt"] <= request["at"] <= resume["endedAt"]
            assert resume["receipt"]["execution"]["continuePhases"] is granted
        elif granted:
            assert delegated_edge(prior, attempt, entry, admitted=granted, workers_verified=True)
            delegated.add(run)
        else:
            assert attempt["trigger"] == "advance"
            # One successful command must enclose actual dispatch, even with concurrent siblings.
            assert any(row["action"] == "advance-receipt" and not row["injected"]
                and row["thread"] == record["owner"] and row["handoff"] == record["id"]
                and row["notification"] == run and row["receipt"]["runId"] == attempt["runId"]
                and row["startedAt"] <= attempt["reservedAt"] <= request["at"] <= row["endedAt"]
                for row in trace)
    released = bool(record.get("closed"))
    if released:
        path = instance.root / "instance/plugins/openspec-loop/data.db"
        with contextlib.closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
            assert not db.execute("SELECT handoff FROM workflow_archive_holds WHERE handoff=?", (record["id"],)).fetchone()
    return delegated, dict(continuationGrants=int(granted),
        grantRenewals=sum(a["trigger"] == "resume" and a["continuePhases"] for a in attempts),
        savedOutcomes=sum(e is not None for e in saved), workerLaunches=len(requests),
        delegatedTransitions=len(delegated), parentTransitions=len(attempts) - 1 - len(delegated),
        omittedNotices=len(delegated), noticeAttempts=sum(a["notice"]["state"] == "sent" for a in attempts),
        nativeInvocations=sum(e["action"] == "native-invocation" for e in trace), archiveReleases=int(released))


def verify_delivery(trace, history, parent, submission, attempts, *, decisions=0, resolutions=0,
                    stopped=False, updates=False, concurrent=(), composer=False, delegated=()):
    """Join exact commands and messages to independently witnessed BB notices and saved runs."""
    handoff = submission["handoff"]
    counts = delivery_counts(trace, parent, handoff, history)
    assert counts["receivedDirectives"] == counts["assistantDirectives"] == 1
    assert counts["finalDispositions"] == int(not stopped)
    assert submission["previewDirective"] == directive(handoff)
    messages = assistant_messages(history)
    launch = next(e for e in history if e["type"] == "turn/started")
    assert messages[0]["scope"]["turnId"] == launch["scope"]["turnId"]
    initial = messages[0]["data"]["item"]["text"]
    assert initial.splitlines()[-1] == directive(handoff)
    expected = len(attempts) - len(delegated)
    assert "completion notice" in initial
    if delegated:
        assert "Loop continues eligible phases." in initial
    else:
        assert f"bb openspec-loop advance {submission['runId']} --json" in initial
    if updates:
        assert all(e["data"]["item"]["text"].startswith("Loop ") for e in messages[1:-1])
    else:
        assert len(messages) == 2 + decisions - int(composer)
    assert counts["fixtureReports"] == expected and counts["ownerResumes"] == decisions
    rows = [e for e in trace if e.get("thread") == parent and e.get("handoff") == handoff and not e.get("injected")]
    winners = [e for e in rows if e["action"] == "start-receipt" and "previewDirective" in e]
    assert len(winners) == 1 and winners[0]["previewDirective"] == directive(handoff)
    assert winners[0]["runId"] == submission["runId"] == attempts[0]["runId"]
    resumes = [e for e in rows if e["action"] == "resume-receipt"]
    assert len(resumes) == decisions + resolutions
    matches = completion_notices(history, parent, attempts)
    assert sum(fixture_notice(e) for e in history) == expected
    assert counts["advanceReceipts"] + counts["advanceFailures"] == expected + len(set(concurrent) - set(delegated)) + counts["settlementRechecks"]
    for index, (attempt, match) in enumerate(zip(attempts, matches)):
        run = attempt["runId"]
        assert attempt["handoffId"] == handoff
        related = [e for e in rows if e.get("notification") == run]
        if run in delegated:
            assert not match and not related and not any(fixture_notice(e, run) for e in history)
            continue
        assert match and fixture_notice(match["notice"], run) and match["end"]
        report, = [e for e in related if e["action"] == "parent-report"]
        commands = [e for e in related if e["action"] in ("advance-receipt", "advance-failure")]
        assert commands and "failure" not in report and related[-1] == report
        assert report["notice"] in match["notice"]["data"]["input"][0]["text"]
        # Only the initial batch may overlap. Each recheck follows same-run settling.
        first = 2 if run in concurrent else 1
        rechecks = len(commands) - first
        assert [e["batch"] for e in commands] == [0] * first + list(range(1, rechecks + 1))
        if rechecks:
            assert all(e.get("receipt", {}).get("settling", {}).get("run") == run for e in commands[:-1])
        assert any(all(receipt.get(key) == report.get(key) for key in
                       ("runId", "attempt", "execution", "decision", "disposition", "checkoutReleased"))
                   for e in commands if (receipt := e.get("receipt")))
        decision = report.get("decision")
        question = bool(decision and not decision.get("answer"))
        final = index == len(attempts) - 1
        target = attempt if question or final else attempts[index + 1]
        assert report["runId"] == target["runId"] and report["attempt"] == target["attempt"]
        assert report["execution"]["callId"] == target["callId"]
        if final and stopped:
            assert report["stopReason"]["kind"] == "checker-progress" and report["checkoutReleased"] is False
        elif final:
            assert report["disposition"] == "confirmed-archive" and report["checkoutReleased"] is True
        if question:
            answer, = [e for e in rows if e["action"] in ("parent-decision-answered", "owner-decision-answered")
                       and e["runId"] == run and e["decision"] == decision["id"]]
            resume, = [e for e in resumes if e["predecessor"] == run]
            source = "parent" if decision["kind"] == "routine" else "human"
            assert answer["source"] == resume["source"] == source
            assert rows.index(report) < rows.index(answer) < rows.index(resume)
            assert resume["receipt"]["runId"] == attempts[index + 1]["runId"]
            assert resume["receipt"]["attempt"] == attempts[index + 1]["attempt"]
        if final or (question and decision["kind"] == "scope" and not composer):
            reply, = [e for e in messages if e["scope"]["turnId"] == match["start"]["scope"]["turnId"]
                      and match["accepted"]["seq"] < e["seq"] < match["end"]["seq"]
                      and hashlib.sha256(e["data"]["item"]["text"].encode()).hexdigest() == report["replyDigest"]]
            disposition = "Verification stopped. Checkout held." if stopped else "Archive confirmed. Checkout released."
            assert reply["data"]["item"]["text"] == (disposition if final else f"Decision needed for {run}. {decision['question']}")
        else:
            assert "replyDigest" not in report
    counts.update(acceptedNotices=expected, parentCloseouts=int(not stopped), decisions=len(resumes),
                  parentWakeUps=sum(starting_notice(history, m) for m in matches if m),
                  parentResolutions=sum(e["source"] == "parent" for e in resumes))
    assert counts["parentResolutions"] == resolutions
    return counts


def notice_evidence(events, run, digest):
    requested = [e for e in events if fixture_notice(e, run)]
    evidence = {"notice": presence(requested)}
    if any(not e["data"].get("requestId") for e in requested):
        return evidence
    handling = accepted_notice(events, requested[0]) if len(requested) == 1 else None
    evidence["accepted"] = presence(handling)
    if handling:
        turn = handling["start"]["scope"]["turnId"]
        # A trace precedes the ACP reply. Only BB can witness a delivered message.
        messages = [e for e in events if e.get("type") == "item/completed"
                    and e.get("scope", {}).get("turnId") == turn
                    and e.get("data", {}).get("item", {}).get("type") == "agentMessage"
                    and e["createdAt"] >= handling["accepted"]["createdAt"]]
        accepted = [e for e in events if e.get("type") == "turn/input/accepted"
                    and (e.get("scope") or e["data"].get("scope", {})).get("turnId") == turn]
        if not handling["steered"] and len(requested) == len(accepted) == 1:
            if not messages:
                evidence["reply"] = "absent"
            elif any(hashlib.sha256(e["data"]["item"]["text"].encode()).hexdigest() == digest
                     for e in messages if isinstance(e["data"]["item"].get("text"), str)):
                evidence["reply"] = "observed"
    return evidence


def fixture_notice_ids(events, runs):
    ids = set()
    for run in runs:
        requests = [event for event in events if fixture_notice(event, run)]
        if len(requests) == 1 and accepted_notice(events, requests[0]):
            ids.add(requests[0]["data"]["requestId"])
    return ids


class ScriptedDelivery:
    def __init__(self, instance, report, timeout, read_events):
        self.instance, self.report = instance, report
        self.timeout, self.read_events = timeout, read_events
        self.parent = self.run = self.handoff = None
        self.submitted_run = None
        self.launch_binding = None
        self.events = []
        self.replay_start = 0
        self.checked = set()
        self.runs = set()
        self.revise_clearances = {}
        self.wait_name = "submission"
        (instance.root / "scripted-delivery").touch()
        self.arm()

    def arm(self):
        self.deadline = time.monotonic() + self.timeout
        path = self.instance.root / "delivery-deadline"
        temp = path.with_suffix(".tmp")
        temp.write_text(str(int((time.time() + self.timeout) * 1000)))
        temp.replace(path)

    def reports(self):
        return [e for e in self.events if e.get("thread") == self.parent
                and e.get("action") == "parent-report" and e.get("handoff") == self.handoff
                and e.get("notification") in self.runs]

    def binding(self, run, deadline, before=None, candidate=None):
        """Read the exact attempt and direct successor without reconciling Loop."""
        try:
            remaining(deadline)
            rows = self.instance.loop_attempts(self.parent, self.handoff)
            remaining(deadline)
        except DeliveryFailure:
            raise
        except (subprocess.TimeoutExpired, TimeoutError) as error:
            raise DeliveryFailure("timeout") from error
        except (OSError, RuntimeError, sqlite3.Error) as error:
            raise DeliveryFailure("command") from error
        except json.JSONDecodeError as error:
            raise DeliveryFailure("malformed") from error
        current = [r for r in rows if r["runId"] == run]
        if len(current) != 1:
            raise DeliveryFailure("inspection")
        children = [r for r in rows if r.get("predecessor") == run
                    and (before is None or r["reservedAt"] <= before)]
        if len(children) > 1:
            raise DeliveryFailure("lineage")
        for entry in current + children:
            if (entry.get("handoffId") != self.handoff or entry.get("ownerThreadId") != self.parent
                    or not entry.get("attempt") or not entry.get("callId")):
                raise DeliveryFailure("lineage")
        if not children or (candidate is not None and children[0]["runId"] != candidate):
            return current[0], None
        child = children[0]
        if child["attempt"] == current[0]["attempt"] or child["callId"] == current[0]["callId"]:
            raise DeliveryFailure("lineage")
        return current[0], child

    def delegated_child(self, candidate, deadline):
        """A delegated worker can report failure before its first clearance."""
        if not (self.instance.root / "grant-continuation").exists():
            return False
        for predecessor in self.runs:
            prior, child = self.binding(predecessor, deadline, candidate=candidate)
            if (child and child.get("trigger") == "delegated" and child.get("continuePhases") is True
                    and prior.get("continuePhases") is True):
                return True
        return False

    def check_progress(self, deadline):
        owner_runs = []
        for index, event in enumerate(self.events):
            if index in self.checked:
                continue
            if event["action"] == "error":
                raise DeliveryFailure("fixture")
            if event["action"] == "cleared":
                # Resume has no advance receipt. Bind its clearance to the answered run
                # before accepting either the clearance or a later report from that worker.
                if event["stage"] == "Revise" and not owner_runs:
                    if not self.delegated_child(event["runId"], deadline):
                        continue
                elif event["stage"] == "Revise":
                    predecessor = owner_runs[-1]
                    _, successor = self.binding(predecessor, deadline, candidate=event["runId"])
                    if not successor:
                        self.checked.add(index)
                        continue
                    remaining(deadline)
                    self.revise_clearances[predecessor] = event
                self.runs.add(event["runId"])
                self.checked.add(index)
                continue
            if event.get("thread") != self.parent or event.get("injected"):
                continue
            if event["action"] in ("owner-decision-answered", "parent-decision-answered") and event.get("runId") in self.runs:
                owner_runs.append(event["runId"])
            if event["action"] == "owner-failure" and event.get("handoff") == self.handoff:
                self.run = event.get("runId")
                self.wait_name = "owner-resume"
                raise DeliveryFailure(event["failure"])
            if event["action"] != "parent-report" or event.get("handoff") != self.handoff:
                continue
            run, bound = event["notification"], event.get("runId")
            failure = event.get("failure")
            if failure == "launch-held":
                execution = event["execution"]
                prior = execution["predecessor"]
                if prior not in self.runs or run != bound:
                    continue
                parent, held = self.binding(prior, deadline, candidate=run)
                if (not held or not parent.get("continuePhases") or held.get("workerId") or held.get("completion")
                        or held.get("trigger") != "delegated" or not held.get("continuePhases")
                        or held["attempt"] != event["attempt"] or held["callId"] != execution.get("callId")
                        or held["phase"] != execution.get("phase") or event.get("checkoutReleased") is not False):
                    continue
                self.runs.add(run)
                self.run = run
                self.launch_binding = (parent, held)
                raise DeliveryFailure(failure)
            if event.get("settlement"):
                failure = "settlement"
            if event.get("disposition") == "confirmed-archive" and not event.get("checkoutReleased"):
                failure = failure or "archive-held"
            if failure and run not in self.runs and self.delegated_child(run, deadline):
                self.runs.add(run)
            if run not in self.runs:
                if failure and owner_runs:
                    # Resume may finish before the worker can write any gate events.
                    for predecessor in reversed(owner_runs):
                        current, successor = self.binding(predecessor, deadline, candidate=run)
                        if successor:
                            self.runs.add(run)
                            self.run = predecessor
                            raise DeliveryFailure(failure, resume_binding=(current, successor))
                    self.checked.add(index)
                continue
            if failure or bound != run:
                self.run = run
                try:
                    _, successor = self.binding(run, deadline)
                except DeliveryFailure as error:
                    if failure:
                        raise DeliveryFailure(failure) from error
                    raise
                if not successor or (bound and bound != run and bound != successor["runId"]):
                    raise DeliveryFailure(failure or "lineage")
                self.runs.add(successor["runId"])
                self.run = successor["runId"]
            self.checked.add(index)

    def read_trace(self):
        """Refresh observed records and report whether the trace was read in full."""
        try:
            self.events = self.read_events(self.instance.root)
            return True
        except (json.JSONDecodeError, UnicodeDecodeError):
            # A partial append must not hide earlier records or establish absence.
            prefix, _ = fixture_event_prefix((self.instance.root / "events.jsonl").read_bytes())
            if len(prefix) > len(self.events):
                self.events = prefix
            return False

    def wait(self, name, predicate, run=None, deadline=None):
        self.wait_name, self.run = name, run
        limit = deadline if deadline is not None else self.deadline
        while True:
            remaining(limit)
            complete = self.read_trace()
            try:
                if self.handoff is None and (self.instance.root / "submission.json").exists():
                    submission = json.loads((self.instance.root / "submission.json").read_text())
                    self.handoff = submission["handoff"]
                    self.submitted_run = submission["runId"]
                    self.runs.add(self.submitted_run)
                    self.run = self.run or self.submitted_run
            except json.JSONDecodeError:
                # The submission receipt may still be in flight.
                complete = False
            if name == "submission" and self.handoff:
                # The next named wait checks progress before its dependent action.
                remaining(limit)
                return self.handoff
            self.check_progress(limit)
            result = predicate(self.events) if complete else None
            if result:
                remaining(limit)
                return result
            time.sleep(min(.3, remaining(limit)))

    def replay(self, name, notice, run):
        """A replay may target an earlier run even while its successor is active."""
        self.wait_name, self.run = name, run
        self.read_trace()
        self.replay_start = len(self.events)
        deadline = time.monotonic() + self.timeout
        cutoff = int((time.time() + self.timeout) * 1000)
        self.instance.bb("thread", "tell", self.parent, f"LOOP_FIXTURE_INJECTED_NOTICE {cutoff} {notice}",
                         context={"BB_THREAD_ID": self.parent}, timeout=remaining(deadline))

        def replayed(events):
            return next((e for e in events[self.replay_start:] if e.get("thread") == self.parent
                         and e.get("action") == "parent-report" and e.get("injected")
                         and e.get("handoff") == self.handoff and e.get("notification") == run
                         and e.get("notice") == notice), None)
        result = self.wait(name, replayed, run, deadline)
        if result.get("failure"):
            raise DeliveryFailure(result["failure"])
        return result

    def completion(self, name, run=None):
        def match(events):
            for event in reversed(self.reports()):
                if event.get("injected") or event["notification"] != event.get("runId"):
                    continue
                if run is not None:
                    if event["notification"] != run:
                        continue
                elif (event.get("disposition") != "confirmed-archive" or event.get("checkoutReleased") is not True
                      or not any(e.get("action") == "cleared" and e.get("stage") == "Archive"
                                 and e.get("runId") == event["notification"] for e in events)):
                    continue
                self.run = event["notification"]
                history = self.instance.thread_events(self.parent, deadline=self.deadline)
                attempts = self.instance.loop_attempts(self.parent, self.handoff)
                for attempt, handling in zip(attempts, completion_notices(history, self.parent, attempts)):
                    if (handling and attempt["runId"] == self.run and attempt["attempt"] == event.get("attempt")
                            and attempt["callId"] == event.get("execution", {}).get("callId")
                            and fixture_notice(handling["notice"], self.run)):
                        return event
            return None
        return self.wait(name, match, run)

    def freeze(self, error):
        """Snapshot before releasing holds. A failed evidence read must never mask the cause."""
        before = int(time.time() * 1000)
        # A reply may have arrived between the last poll and the deadline.
        complete = False
        try:
            complete = self.read_trace()
        except OSError:
            pass
        data = self.report["delivery"] = dict.fromkeys(
            ("phase", "executionState", "notice", "accepted", "fixtureReport", "reply", "successor",
             "injected", "checkoutReleased"), "unavailable")
        if (isinstance(error, (subprocess.TimeoutExpired, TimeoutError, WaitTimeout))
                or isinstance(error, URLError) and isinstance(error.reason, TimeoutError)):
            category = "timeout"
        else:
            category = "assertion" if isinstance(error, AssertionError) else "fixture"
        data.update(wait=self.wait_name, category=getattr(error, "category", category))
        deadline = time.monotonic() + 5
        last = next((e for e in reversed(self.events) if e.get("action") == "cleared"
                     and e.get("runId") in self.runs), {})
        run = self.run or last.get("runId") or self.submitted_run
        launch = self.launch_binding
        if launch:
            prior, held = launch
            data.update(priorPhase=prior.get("phase"), priorState=prior.get("state"),
                        phase=held.get("phase"), executionState=held.get("state"))
        counts = self.report.setdefault("deliveryCounts", safe_counts({}))
        if complete:
            try:
                observed = delivery_counts(self.events, self.parent, self.handoff)
                counts.update({k: n for k, n in observed.items() if isinstance(n, int)})
            except (KeyError, TypeError):
                pass
        if not run:
            return
        reports = [e for e in self.reports() if e.get("notification") == run]
        genuine = [e for e in reports if not e.get("injected")]
        receipt = genuine[-1] if genuine else {}
        gate = next((e for e in reversed(self.events) if e.get("action") in ("waiting", "cleared")
                     and e.get("runId") == run), {})
        data["phase"] = gate.get("stage", data["phase"])
        decision = receipt.get("decision")
        for event in self.events:
            if event.get("thread") != self.parent:
                continue
            if (event.get("action") in ("owner-decision-answered", "parent-decision-answered") and event.get("runId") == run
                    and isinstance(decision, dict) and decision.get("id") and event.get("decision") == decision["id"]):
                data["answerRecorded"] = True
            if (event.get("action") == "owner-failure" and event.get("runId") == run
                    and event.get("handoff") == self.handoff):
                answer = event.get("answerRecorded")
                if answer is True:
                    data["answerRecorded"] = True
                elif answer is False:
                    data.setdefault("answerRecorded", False)
                elif data.get("answerRecorded") is not True:
                    data["answerRecorded"] = "unavailable"
        if "checkoutReleased" in receipt:
            data["checkoutReleased"] = receipt["checkoutReleased"]
        if receipt.get("runId") == run:
            data["phase"] = receipt.get("phase", data["phase"])
            data["executionState"] = receipt.get("execution", {}).get("state", "unavailable")
        injected = any(e.get("injected") and e.get("notification") == run and e.get("action") == "parent-report"
                       and e.get("thread") == self.parent and e.get("handoff") == self.handoff
                       for e in self.events[self.replay_start:])
        for key, seen in (("fixtureReport", genuine), ("injected", injected)):
            if complete or seen:
                data[key] = presence(seen)
        try:
            history = self.instance.thread_events(self.parent, deadline=deadline)
            history = [e for e in history if e["createdAt"] <= before]
            data.update(notice_evidence(history, run, receipt.get("replyDigest")))
            if launch:
                request = hold_request(history, held)
                data["holdNotice"] = "observed" if request else "unavailable"
                if request:
                    data["holdAccepted"] = presence(accepted_notice(history, request))
            observed = delivery_counts(None, self.parent, self.handoff, history)
            counts.update({k: n for k, n in observed.items() if isinstance(n, int)})
        except Exception:
            pass  # Keep unknown observations unavailable.
        try:
            resume_binding = getattr(error, "resume_binding", None)
            if resume_binding and resume_binding[0]["runId"] == run:
                current, successor = resume_binding
                if (successor.get("reservedAt") or 0) > before:
                    successor = None
            else:
                current, successor = self.binding(run, deadline, before)
            data["successor"] = presence(successor)
            cancellation = current.get("cancellation", {})
            if cancellation.get("workerId") and (cancellation.get("at") or 0) <= before:
                if cancellation["workerId"] == current.get("workerId"):
                    data["cancellationSource"] = cancellation.get("source")
                    data["cancellationState"] = cancellation.get("state")
            if (current.get("dispatchedAt") or 0) <= before and (current.get("completion", {}).get("at") or 0) <= before:
                data["executionState"] = current["state"]
                data["phase"] = current.get("phase") or data["phase"]
            if successor and (successor.get("dispatchedAt") or 0) <= before:
                if (successor.get("completion", {}).get("at") or 0) <= before:
                    data["successorStatus"] = successor.get("state")
                gate = next((e for e in reversed(self.events) if e.get("runId") == successor["runId"]
                             and e.get("action") in ("waiting", "cleared")), {})
                data["successorPhase"] = gate.get("stage") or successor.get("phase")
                data["successorClearance"] = "cleared" if gate.get("action") == "cleared" else gate.get("kind")
        except Exception:
            pass
