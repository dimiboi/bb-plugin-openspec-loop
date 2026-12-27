"""Bounded observation of the deterministic parent. Only the parent advances Loop."""
import hashlib
import json
import re
import sqlite3
import subprocess
import time
from urllib.error import URLError

from bb_live_probe import _event_before, _turns
from bb_test_instance import fixture_event_prefix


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
    return (event.get("type") == "client/turn/requested" and data.get("originPluginId") == "openspec-loop"
            and data.get("source") == "tell" and data.get("retryOfRequestId") is None
            and data.get("retryAttempt") is None and len(inputs) == 1
            and inputs[0].get("visibility") == "agent-only" and inputs[0].get("type") == "text"
            and bool(re.match(pattern, inputs[0].get("text", ""))))


def accepted_notice(events, notice):
    """Match one original BB request and acceptance to its actual turn."""
    request = notice.get("data", {}).get("requestId")
    if not request or sum(event.get("type") == "client/turn/requested"
                          and event.get("data", {}).get("requestId") == request for event in events) != 1:
        return None
    accepts = [event for event in _turns(events, "input/accepted") if
               event.get("data", {}).get("clientRequestId") == request]
    if len(accepts) != 1:
        return None
    accepted, = accepts
    turn = accepted.get("scope", {}).get("turnId")
    starts = [event for event in _turns(events, "started") if turn and event.get("scope", {}).get("turnId") == turn]
    ends = [event for event in _turns(events, "completed") if turn and event.get("scope", {}).get("turnId") == turn]
    if (len(starts) != 1 or len(ends) > 1 or not _event_before(notice, accepted)
            or not _event_before(starts[0], accepted) or (ends and not _event_before(accepted, ends[0]))):
        return None
    return {"notice": notice, "accepted": accepted, "start": starts[0], "end": ends[0] if ends else None,
            "steered": _event_before(starts[0], notice)}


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
                if event["stage"] == "Revise":
                    if not owner_runs:
                        continue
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
            if event["action"] == "owner-decision-answered" and event.get("runId") in self.runs:
                owner_runs.append(event["runId"])
            if event["action"] == "owner-failure" and event.get("handoff") == self.handoff:
                self.run = event.get("runId")
                self.wait_name = "owner-resume"
                raise DeliveryFailure(event["failure"])
            if event["action"] != "parent-report" or event.get("handoff") != self.handoff:
                continue
            run, bound = event["notification"], event.get("runId")
            failure = event.get("failure")
            if event.get("settlement"):
                failure = "settlement"
            if event.get("disposition") == "confirmed-archive" and not event.get("checkoutReleased"):
                failure = failure or "archive-held"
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
                if notice_evidence(history, event["notification"], event.get("replyDigest")).get("accepted") == "observed":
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
        if (isinstance(error, (subprocess.TimeoutExpired, TimeoutError))
                or isinstance(error, URLError) and isinstance(error.reason, TimeoutError)):
            category = "timeout"
        else:
            category = "assertion" if isinstance(error, AssertionError) else "fixture"
        data.update(wait=self.wait_name, category=getattr(error, "category", category))
        deadline = time.monotonic() + 5
        last = next((e for e in reversed(self.events) if e.get("action") == "cleared"
                     and e.get("runId") in self.runs), {})
        run = self.run or last.get("runId") or self.submitted_run
        if not run:
            return
        reports = [e for e in self.reports() if e.get("notification") == run]
        genuine = [e for e in reports if not e.get("injected")]
        receipt = genuine[-1] if genuine else {}
        gate = next((e for e in reversed(self.events) if e.get("action") in ("waiting", "cleared")
                     and e.get("runId") == run), {})
        data["phase"] = gate.get("stage", "unavailable")
        decision = receipt.get("decision")
        for event in self.events:
            if event.get("thread") != self.parent:
                continue
            if (event.get("action") == "owner-decision-answered" and event.get("runId") == run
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
            data.update(notice_evidence([e for e in history if e["createdAt"] <= before], run,
                                        receipt.get("replyDigest")))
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
