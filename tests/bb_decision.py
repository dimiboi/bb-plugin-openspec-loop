"""Packaged Verify choice, driven by either an isolated BB client or an observed tester."""
import json
from pathlib import Path
import shutil
import subprocess
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from bb_live_probe import accepted_notice
from bb_scripted_delivery import remaining
from bb_test_instance import NODE, REPO, fixture_events, packaged_boundaries
from bb_trial_evidence import observed_widget


def _interaction(event):
    return event["data"]["interaction"] if event["type"] == "system/interaction/lifecycle" else {}


class DecisionTrial:
    def __init__(self, mode, driver, check):
        self.mode, self.driver, self.check = mode, driver, check
        self.instance = driver.instance
        self.manual = mode.startswith("manual-")
        self.turn = "idle" if mode.endswith("idle") else "active"
        self.ids = []
        self.summary = driver.report["decision"] = dict(
            delivery="unknown", humanResponses="unknown", scriptedResponses="unknown",
            approvals="unknown", cancellations="unknown", receipts="unknown", renderedPreviews="unavailable",
            resolutions="unknown", resumptions="unknown", renderedForms="unavailable",
            modelJudgment="unavailable")

    def history(self):
        return self.instance.thread_events(self.driver.parent, deadline=self.driver.deadline)

    def cli(self, *args):
        return self.instance.bb("openspec-loop", *args, context={"BB_THREAD_ID": self.driver.parent},
                                timeout=remaining(self.driver.deadline))

    def request(self, path="", value=None):
        data = json.dumps({"value": value}).encode() if value is not None else (b"" if path else None)
        with urlopen(Request(self.url + path, data=data, headers={"Content-Type": "application/json"}),
                     timeout=remaining(self.driver.deadline)) as response:
            return json.load(response)

    def collect(self, runs):
        """Check the pending BB payload independently of the ACP request and journal."""
        run = runs[-1]
        d = self.driver
        d.wait("decision-form", lambda rows: sum(e["action"] == "decision-detached" for e in rows) > len(self.ids),
               run["runId"])
        if self.turn == "idle":
            d.wait("decision-idle", lambda _: sum(e["type"] == "turn/completed" for e in self.history()) ==
                   sum(e["type"] == "turn/started" for e in self.history()), run["runId"])
        history = self.history()
        active = sum(e["type"] == "turn/started" for e in history) - sum(e["type"] == "turn/completed" for e in history)
        self.check("parentAtSubmission", active == int(self.turn == "active"))
        event, = [i for e in history if (i := _interaction(e)).get("status") == "pending" and i["id"] not in self.ids]
        self.ids.append(event["id"])
        self.url = f"{self.instance.url}/api/v1/threads/{d.parent}/interactions/{event['id']}"
        detail = self.request()
        payload = detail["payload"]["data"]
        current = self.cli("status", d.handoff)
        decision, = current["decisions"]
        presentation, = decision["presentations"]
        openings = presentation["openings"]
        self.reference = dict(handoff=d.handoff, run=run["runId"], attempt=run["attempt"],
                              decision=decision["id"], receipt=openings[-1]["opening"])
        expected = {**self.reference, "change": "show-greeting", "call": run["callId"], "phase": "Verify",
                    **{k: decision[k] for k in ("question", "evidence", "consequence")},
                    **{k: presentation[k] for k in ("options", "recommended", "rationale")}}
        expected["opening"] = expected.pop("receipt")
        self.check("originalComposer", event["origin"] == detail["origin"] ==
                   dict(kind="plugin", pluginId="openspec-loop", rendererId="openspec-loop-decision") and
                   detail["threadId"] == d.parent and detail["id"] == event["id"] and detail["status"] == "pending"
                   and all(payload.get(k) == v for k, v in expected.items()) and
                   len(openings) == len(self.ids) and not openings[-1].get("outcome"))
        if len(openings) == 2:
            self.check("cancelledWithoutReceipt", openings[0]["outcome"] == "cancelled" and
                       not openings[0].get("response") and openings[0]["opening"] != expected["opening"])
            self.summary["cancellations"] = 1
        self.check("heldWithoutAuthority", not decision.get("answer") and not decision.get("reserved")
                   and not decision.get("delivered") and not current["checkoutReleased"]
                   and current["runId"] == run["runId"] and current["governingDecisions"] == [decision["id"]]
                   and len(self.instance.loop_attempts(d.parent, d.handoff)) == 3
                   and sum(e["action"] == "spawn-request" for e in packaged_boundaries(self.instance.root)) == 3
                   and not any(e["action"] == "native-invocation" for e in fixture_events(self.instance.root)))
        return detail

    def submit(self):
        d = self.driver
        d.wait("decision-form", lambda rows: any(e["action"] == "decision-detached" for e in rows))
        runs = self.instance.loop_attempts(d.parent, d.handoff)
        self.check("verifyChoice", [r["phase"] for r in runs] == ["Review", "Apply", "Verify"])
        self.notice = d.completion("decision-form", runs[-1]["runId"])["notice"]
        hook = getattr(self.instance, "submit_decision", None)
        for mode in (["cancel", "active"] if self.mode == "cancel" else [self.mode]):
            detail = self.collect(runs)
            if hasattr(self.instance, "observe_widget"):
                d.wait_name = "rendered-decision"
            if len(self.ids) == 1:
                self.summary["pendingPreviews"] = observed_widget(self.instance, "decision", runs)
            observer = getattr(self.instance, "observe_decision_form", None)
            if observer:
                self.check("observedMatchingForm", observer(detail) is True)
                self.summary["renderedForms"] = len(self.ids)
            opening = self.reference["receipt"]
            if mode == "cancel":
                if hook:
                    hook(mode, detail, None)
                else:
                    self.request("/cancel")
                continue
            if self.manual:
                text = hook(mode, detail, None)
                self.check("witnessedCustomInput", isinstance(text, str) and text.strip())
                self.value = dict(opening=opening, text=text)
            else:
                self.value = dict(opening=opening, **(dict(option="welcome") if mode == "active" else
                                                       dict(text="  Greetings friend  ")))
                if hook:
                    hook(mode, detail, self.value.copy())
                else:
                    self.request("/respond", self.value)
            self.answer = self.value.get("text") or next(o["label"] for o in detail["payload"]["data"]["options"]
                                                        if o["id"] == self.value["option"])

            self.summary.update(humanResponses=int(self.manual), scriptedResponses=int(not self.manual))

    def observe_saved(self, record):
        """Keep independently proven milestones even if a later check fails."""
        ref = getattr(self, "reference", None)
        if not ref or record.get("id") != ref["handoff"]:
            return
        matches = [d for d in record.get("decisions", []) if d.get("id") == ref["decision"]
                   and d.get("run") == ref["run"] and d.get("attempt") == ref["attempt"]]
        if len(matches) != 1:
            return
        decision, = matches
        replies = [o["response"] for p in decision.get("presentations", []) for o in p["openings"]
                   if o.get("opening") == ref["receipt"] and o.get("response")]
        if len(replies) != 1 or replies[0].get("receipt") != ref["receipt"] or replies[0].get("source") != "composer":
            return
        self.summary["receipts"] = 1
        reply, = replies
        if not (decision.get("receipt") == ref["receipt"] and decision.get("source") == "human"
                and decision.get("interpretation") and decision.get("answer")
                and decision["answer"] == (reply.get("option") or {}).get("label", reply.get("text"))):
            return
        self.summary["resolutions"] = 1
        reserved = decision.get("reserved")
        if reserved and any((e["id"], e["attempt"], e["call"], e["phase"]) ==
                            (reserved["run"], reserved["attempt"], reserved["call"], "Revise")
                            for e in record.get("executions", [])):
            self.summary["resumptions"] = 1

    def verify(self, history, events, final, runs):
        from bb_trial_evidence import decision_delivery
        delivery = decision_delivery(history, self.reference)
        self.summary["delivery"] = delivery
        self.check("detachedDelivery", delivery == self.turn)
        decision, = final["decisions"]
        presentation, = decision["presentations"]
        response = presentation["openings"][-1]["response"]
        self.check("oneExactResponse", len(presentation["openings"]) == len(self.ids)
                   and decision["id"] == self.reference["decision"] and decision["source"] == "human"
                   and decision["receipt"] == response["receipt"] == self.reference["receipt"]
                   and response["source"] == "composer" and decision["answer"] == self.answer
                   and decision["interpretation"] and decision["interpretation"] != self.answer
                   and (response.get("text") == self.value["text"] if "text" in self.value else
                        response["option"] == next(o for o in presentation["options"] if o["id"] == self.value["option"])))
        self.check("workerToolIsolation", [e["thread"] for e in events if e["action"] == "decision-tools"
                   and not e["parent"]] == [r["workerId"] for r in runs] and
                   [e["thread"] for e in events if e["action"] == "decision-tools" and e["parent"]] ==
                   [self.driver.parent] * len(self.ids))
        self.check("lostResultControl", sum(e["action"] == "discarded-tool-result" for e in events) ==
                   int(self.mode == "lost"))
        checkout = self.instance.checkout
        greeting = self.answer.strip() + ", Ada!"
        archive = Path(final["outcome"]["archive"])
        canonical = (checkout / "openspec/specs/greeting/spec.md").read_text()
        self.check("selectedGreeting", greeting in (archive / "tasks.md").read_text() and
                   greeting in (archive / "specs/greeting/spec.md").read_text() and greeting in canonical
                   and "sole field is message" in canonical and
                   subprocess.check_output([NODE, "greet.mjs", "--welcome", "Ada"], cwd=checkout,
                                           text=True, timeout=10) == greeting + "\n")
        # Exclude only the exact, separately proven interactions from generic attribution.
        lifecycle = [e for e in history if _interaction(e).get("id") in self.ids]
        expected = ["pending", "interrupted"] if self.mode == "cancel" else []
        self.check("nativeFormLifecycle", [_interaction(e)["status"] for e in lifecycle] == expected + ["pending", "resolved"]
                   and _interaction(lifecycle[-1])["resolution"]["kind"] == "plugin_submitted")
        results = [e for e in history if e["type"] == "client/turn/requested" and
                   e["data"].get("systemMessageKind") == "tool-result-delivered" and
                   (e["data"].get("systemMessageSubject") or {}).get("toolName") == "openspec_loop_decision"]
        self.check("oneResultPerOpening", len(results) == len(self.ids) and all(accepted_notice(history, r)
                   and lifecycle[2*i+1]["seq"] < r["seq"] and r["data"]["initiator"] == "system"
                   for i, r in enumerate(results)))
        if self.mode == "cancel":
            self.check("cancelledToolFailed", results[0]["seq"] < lifecycle[2]["seq"] and
                       "Your earlier openspec_loop_decision tool call failed:" in results[0]["data"]["input"][0]["text"])
        self.summary["cancellations"] = len(self.ids) - 1
        self.check("recordedDecision", all(self.summary[key] == 1 for key in ("receipts", "resolutions", "resumptions")))
        return [e for e in history if e not in lifecycle and e not in results]

    def verify_release(self, runs, attribution, complete):
        # Restore the separately verified response to the totals before asking the browser.
        counts = self.driver.report["deliveryCounts"]
        revision = self.driver.report["revision"]
        if complete:
            self.summary["approvals"] = attribution["observedApprovals"]
            if type(attribution["count"]) is int:
                counts["nativeInteractions"] += 1
                counts["interventionCount"] += 1
                counts["humanInputs"] += self.summary["humanResponses"]
                counts["scriptedOwnerInputs"] += self.summary["scriptedResponses"]
                revision.update(interventionCount=counts["interventionCount"],
                                scriptedOwnerAnswerInputs=counts["scriptedOwnerInputs"])
        if hasattr(self.instance, "observe_widget"):
            self.driver.wait_name = "rendered-release"
        counts["renderedPreviews"] = self.summary["renderedPreviews"] = observed_widget(self.instance, "released", runs)
        if self.manual:
            self.check("observedBothViews", self.summary["pendingPreviews"] == self.summary["renderedPreviews"]
                       == self.summary["renderedForms"] == 1)

    def replay_answer(self):
        try:
            self.request("/respond", self.value)
        except HTTPError as error:
            if error.code != 409:
                raise
            error.close()
        else:
            raise AssertionError("Closed interaction accepted stale response")
        ref = self.reference
        try:
            self.cli("answer", ref["handoff"], ref["attempt"], ref["decision"], "--receipt", ref["receipt"],
                     "--interpretation", "Stale control.")
        except RuntimeError as error:
            if "Stale owner decision" not in str(error):
                raise
        else:
            raise AssertionError("Stale resolution accepted")

    def later(self, runs, record):
        """Isolate later same-name admission from the completed delivery counts."""
        d = self.driver
        path = Path("openspec/changes/show-greeting")
        shutil.copytree(REPO / "tests/fixtures/greeting" / path, self.instance.checkout / path)
        hold = self.instance.root / "hold-later-review"
        hold.touch()
        try:
            d.arm()
            later = self.cli("start", "show-greeting")
            self.check("laterAdmission", later["handoff"] != d.handoff and later["phase"] == "Review")
            d.wait("later-review", lambda rows: any(e["action"] == "cleared" and e["runId"] == later["runId"]
                                                    for e in rows), later["runId"])
            def snapshot():
                old, = [r for r in self.instance.loop_records(d.parent) if r["id"] == d.handoff]
                new, = [r for r in self.instance.loop_records(d.parent) if r["id"] == later["handoff"]]
                self.check("stableAcrossReplay", old["decisions"] == record["decisions"] and
                           len(old["executions"]) == len(runs) and len(new["executions"]) == 1
                           and not new.get("decisions") and not new.get("closed") and not new.get("intent") and
                           not new.get("outcome") and sum(e["action"] == "spawn-request" for e in
                           packaged_boundaries(self.instance.root)) == len(runs)+1 and
                           sum(e["action"] == "native-invocation" for e in fixture_events(self.instance.root)) == 1)
                return new["executions"][0]["id"]
            self.check("laterReviewBinding", snapshot() == later["runId"])
            self.replay_answer()
            d.replay("later-replay", self.notice, self.reference["run"])
            self.check("unchangedLaterReview", snapshot() == later["runId"])
            self.cli("stop", later["handoff"])
        finally:
            hold.unlink(missing_ok=True)
