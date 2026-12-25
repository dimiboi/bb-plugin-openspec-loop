"""Bounded observation of the deterministic parent. Only the parent advances Loop."""
import hashlib
import json
import time

from bb_live_probe import _notice
from bb_live_revision import handling_turn


class DeliveryFailure(RuntimeError):
    def __init__(self, category):
        super().__init__(category)
        self.category = category


def remaining(deadline):
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise DeliveryFailure("timeout")
    return min(seconds, 55)


def presence(value):
    return "observed" if value else "absent"


def notice_evidence(events, run, digest):
    requested = [e for e in events if _notice(e, run)]
    evidence = {"notice": presence(requested)}
    if any(not e["data"].get("requestId") for e in requested):
        return evidence
    handling = handling_turn(events, run, strict=True)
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


class ScriptedDelivery:
    def __init__(self, instance, report, timeout, read_events):
        self.instance, self.report = instance, report
        self.timeout, self.read_events = timeout, read_events
        self.parent = self.run = self.handoff = None
        self.events = []
        self.replay_start = 0
        self.checked = set()
        self.runs = set()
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

    def stock(self, run, deadline, before=None):
        """Check direct successor independently of advance replies, including a lost reply."""
        ctx = {"BB_THREAD_ID": self.parent}
        rows = self.instance.bb("workflows", "list", "--limit", "50", context=ctx, timeout=remaining(deadline))
        if len(rows) >= 50:
            raise ValueError("Incomplete stock listing")
        current = next(r for r in rows if r["id"] == run)
        children = [r for r in rows if r.get("resumedFromRunId") == run
                    and (before is None or r["createdAt"] <= before)]
        if len(children) > 1:
            raise DeliveryFailure("lineage")
        if not children:
            return current, None
        child = self.instance.history(children[0]["id"], ctx, timeout=remaining(deadline))[0]
        if (child["id"] != children[0]["id"] or child.get("resumedFromRunId") != run
                or child["args"]["handoff"] != self.handoff or child["originThreadId"] != self.parent):
            raise DeliveryFailure("lineage")
        return current, child

    def check_progress(self, deadline):
        for index, event in enumerate(self.events):
            if index in self.checked:
                continue
            if event["action"] == "error":
                raise DeliveryFailure("fixture")
            if event["action"] == "cleared":
                self.runs.add(event["runId"])
            if event.get("thread") != self.parent or event.get("injected"):
                continue
            if event["action"] == "owner-failure" and event.get("handoff") == self.handoff:
                self.run = event.get("workflowId")
                self.wait_name = "owner-resume"
                raise DeliveryFailure(event["failure"])
            if event["action"] != "parent-report" or event.get("handoff") != self.handoff:
                continue
            run, bound = event["notification"], event.get("workflowId")
            if run not in self.runs:
                continue
            failure = event.get("failure")
            if event.get("settlement"):
                failure = "settlement"
            if event.get("disposition") == "confirmed-archive" and not event.get("checkoutReleased"):
                failure = failure or "archive-held"
            if failure or bound != run:
                self.run = run
                try:
                    _, successor = self.stock(run, deadline)
                except Exception as error:
                    raise DeliveryFailure(failure or "lineage") from error
                if not successor or (bound and bound != run and bound != successor["id"]):
                    raise DeliveryFailure(failure or "lineage")
                self.runs.add(successor["id"])
                self.run = successor["id"]
            self.checked.add(index)

    def wait(self, name, predicate, run=None, deadline=None):
        self.wait_name, self.run = name, run
        limit = deadline if deadline is not None else self.deadline
        while True:
            remaining(limit)
            try:
                self.events = self.read_events(self.instance.root)
                if self.handoff is None and (self.instance.root / "submission.json").exists():
                    submission = json.loads((self.instance.root / "submission.json").read_text())
                    self.handoff = submission["handoff"]
                    self.runs.add(submission["workflowId"])
                    self.run = self.run or submission["workflowId"]
                self.check_progress(limit)
                result = predicate(self.events)
            except json.JSONDecodeError:
                # The writer may still be appending the last JSONL record.
                result = None
            if result:
                remaining(limit)
                return result
            time.sleep(min(.3, remaining(limit)))

    def replay(self, name, notice, run):
        """A replay may target an earlier run even while its successor is active."""
        self.wait_name, self.run = name, run
        self.replay_start = len(self.read_events(self.instance.root))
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
                if event.get("injected") or event["notification"] != event.get("workflowId"):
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
                if any(_notice(row, event["notification"]) for row in history):
                    return event
            return None
        return self.wait(name, match, run)

    def freeze(self, error):
        """Snapshot before releasing holds. A failed evidence read must never mask the cause."""
        before = int(time.time() * 1000)
        # A reply may have arrived between the last poll and the deadline.
        complete = False
        try:
            self.events = self.read_events(self.instance.root)
            complete = True
        except (json.JSONDecodeError, UnicodeDecodeError):
            try:
                prefix = []
                for line in (self.instance.root / "events.jsonl").read_bytes().splitlines():
                    prefix.append(json.loads(line))
            except (ValueError, OSError):
                if len(prefix) > len(self.events):
                    self.events = prefix
        except OSError:
            pass
        data = self.report["delivery"] = dict.fromkeys(
            ("phase", "stockStatus", "notice", "accepted", "fixtureReport", "reply", "successor",
             "injected", "checkoutReleased"), "unavailable")
        data.update(wait=self.wait_name, category=getattr(error, "category",
                    "assertion" if isinstance(error, AssertionError) else "fixture"))
        deadline = time.monotonic() + 5
        last = next((e for e in reversed(self.events) if e.get("action") == "cleared"), {})
        run = self.run or last.get("runId")
        if not run:
            return
        reports = [e for e in self.reports() if e.get("notification") == run]
        genuine = [e for e in reports if not e.get("injected")]
        receipt = genuine[-1] if genuine else {}
        if run == last.get("runId"):
            data["phase"] = last.get("stage", "unavailable")
        decision = receipt.get("decision")
        for event in self.events:
            if event.get("thread") != self.parent:
                continue
            if (event.get("action") == "owner-decision-answered" and event.get("runId") == run
                    and isinstance(decision, dict) and decision.get("id") and event.get("decision") == decision["id"]):
                data["answerRecorded"] = True
            if (event.get("action") == "owner-failure" and event.get("workflowId") == run
                    and event.get("handoff") == self.handoff and not data.get("answerRecorded")):
                data["answerRecorded"] = event.get("answerRecorded") is True
        for field in ("phase", "stockStatus", "checkoutReleased"):
            if field in receipt:
                data[field] = receipt[field]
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
            current, successor = self.stock(run, deadline, before)
            data["successor"] = presence(successor)
            if (current.get("startedAt") or 0) <= before and (current.get("finishedAt") or 0) <= before:
                data["stockStatus"] = current["status"]
                data["phase"] = current.get("phase") or data["phase"]
            if successor and (successor.get("startedAt") or 0) <= before:
                if (successor.get("finishedAt") or 0) <= before:
                    data["successorStatus"] = successor.get("status")
                gate = next((e for e in reversed(self.events) if e.get("runId") == successor["id"]
                             and e.get("action") in ("waiting", "cleared")), {})
                data["successorPhase"] = gate.get("stage") or successor.get("phase")
                data["successorClearance"] = "cleared" if gate.get("action") == "cleared" else gate.get("kind")
        except Exception:
            pass
