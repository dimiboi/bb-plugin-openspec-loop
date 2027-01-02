"""Offline failure controls. No BB, Chrome or WebDriver service is started."""
import ast
from http.client import RemoteDisconnected
import json
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from bb_decision import DecisionTrial
import bb_rendered_decision
from bb_rendered_decision import Chrome, RenderedDecision, coexist_main, expected_rows, heading, observe_lost_admission, row_labels
from bb_scripted_delivery import ScriptedDelivery
from bb_test_instance import DisposableBB, WaitTimeout, until
from bb_trial import failure_summary


class RenderedDecisionTests(unittest.TestCase):
    @patch("bb_rendered_decision.saved_handoff", return_value={})
    @patch("bb_rendered_decision.observation_state")
    def test_reload_and_worker_navigation_require_matching_phase_rows(self, state, handoff):
        attempts = [dict(handoffId="fixture", runId=str(i), attempt="attempt" + str(i), callId="call" + str(i),
                         workerId="worker" + str(i), state=state, phase=phase, title=title)
                    for i, (state, phase, title) in enumerate((("completed", "Review", "Review: feature"),
                                                              ("failed", "Apply", "Apply: feature"),
                                                              ("completed", "Apply", "Repair: feature"),
                                                              ("completed", "Verify", "Verify: feature")))]
        for stage, worker in (("released", "worker0"), ("repair", "worker1"), ("decision", "worker3")):
            with self.subTest(stage=stage), patch("bb_rendered_decision.Chrome") as chrome, \
                    patch("bb_rendered_decision.history_count", return_value=1) as history:
                browser, instance = chrome.return_value, SimpleNamespace(bb=Mock())
                observed = attempts
                handoff.return_value = {}
                if stage == "repair":
                    repair = dict(attempts[2], state="running", dispatch={
                        "requestId": "fixture-request", "turnId": "fixture-turn",
                        "providerSession": "fixture-session", "startedAt": 1_700,
                    })
                    handoff.return_value = dict(args={"attempt": repair["attempt"]}, boundRunId=repair["runId"])
                    observed = [*attempts[:2], repair]
                self.assertEqual(RenderedDecision.observe_widget(instance, stage, observed), 1)
                browser.request.assert_called_once_with("POST", "/refresh", {})
                self.assertEqual(history.call_args_list[0], history.call_args_list[1])
                expected, hidden = history.call_args.args[1:]
                # A repair belongs under Verify, and the row states come from saved run state.
                self.assertEqual([row["heading"] for row in expected], ["Review", "Apply", "Verify", "Verify"][:len(observed)])
                self.assertEqual([row["name"] for row in expected],
                                 ["Review plan", "Implement change", "Fix findings", "Check implementation"][:len(observed)])
                self.assertEqual(expected[1]["labels"], ["Failed"])
                self.assertEqual([row["name"] for row in expected if row.get("running")], ["Fix findings"] if stage == "repair" else [])
                if stage == "repair":
                    self.assertEqual(expected[2]["labels"], [""])
                self.assertTrue(all(row["link"] for row in expected))
                self.assertLessEqual({"worker1", "call2", "attempt0", "fixture", "Review: feature", "Repair: feature"}, set(hidden))
                browser.wait_for_worker.assert_called_once_with(worker)
                browser.owner.assert_called_once_with(instance)
                self.assertEqual(history.call_count, 3)
                if stage == "decision":
                    browser.close.assert_not_called()
                    fresh = dict(attempts[-1], runId="fresh", workerId="worker4", attempt="a4", callId="c4")
                    RenderedDecision.observe_widget(instance, "released", [*attempts, fresh])
                    self.assertEqual([call.args[0] for call in browser.wait_for_worker.call_args_list],
                                     ["worker3", "worker0", "worker3", "worker4"])
                    positions = [(call.args[1]["heading"], call.args[2]) for call in browser.wait.call_args_list
                                 if "const [target, position]" in call.args[0]]
                    self.assertEqual(positions, [("Verify", 1), ("Review", 0), ("Verify", 1), ("Verify", 2)])
                if stage == "repair":
                    browser.close.assert_not_called()
                    RenderedDecision.observe_widget(instance, "released", attempts)
                    chrome.assert_called_once_with(instance, "repair")
                    self.assertEqual(history.call_count, 6)
                    self.assertEqual(browser.wait_for_worker.call_count, 2)
                browser.close.assert_called_once()

        with patch("bb_rendered_decision.Chrome") as chrome, \
                patch("bb_rendered_decision.history_count", side_effect=[1, WaitTimeout("mismatch")]):
            with self.assertRaises(WaitTimeout):
                RenderedDecision.observe_widget(instance, "released", attempts)
            chrome.return_value.wait_for_worker.assert_not_called()

    @patch("bb_rendered_decision.Chrome")
    @patch("bb_rendered_decision.observation_state")
    def test_repair_observation_requires_the_saved_turn_start(self, state, chrome):
        run = dict(runId="repair", attempt="a0", phase="Apply", title="Repair: feature", workerId="worker",
                   handoffId="fixture", state="running")
        handoff = dict(args={"attempt": run["attempt"]}, boundRunId=run["runId"])
        instance = SimpleNamespace(bb=Mock(), trial_parent="thr_fixture_parent", loop_records=lambda owner: [dict(handoff, id="fixture")])
        for repair in (run, dict(run, state="queued")):
            with self.subTest(repair=repair), self.assertRaisesRegex(AssertionError, "saved turn start"):
                RenderedDecision.observe_widget(instance, "repair", [repair])
        chrome.return_value.wait.assert_not_called()

    @patch("bb_rendered_decision.saved_handoff", return_value={"acceptances": [{"run": "review", "result": {"destination": "next"}}]})
    @patch("bb_rendered_decision.Chrome")
    def test_composer_recovery_requires_matching_panel_without_a_preview(self, chrome, handoff):
        attempt = dict(handoffId="fixture", runId="review", attempt="a0", callId="c0", workerId="worker0",
                       state="completed", phase="Review", title="Review: feature")
        instance = SimpleNamespace(bb=Mock())
        browser = chrome.return_value
        browser.wait.side_effect = ["composer toggle", "delivery entry", True, "worker link"]
        observe_lost_admission(instance, attempt, "feature")
        toggle, entry, panel, worker = browser.wait.call_args_list
        self.assertTrue(all(step.kwargs == {"click": True} for step in (toggle, entry, worker)))
        self.assertIn("previewSelector", toggle.args[0])
        self.assertIn("aria-controls", entry.args[0])
        self.assertEqual(entry.args[1], "feature")
        self.assertEqual(panel.args[1], [dict(heading="Review", name="Review plan",
                                              labels=["Passed"], link=True)])
        self.assertEqual(panel.args[3], 0)
        self.assertEqual(worker.args[1:], (panel.args[1][0], 0))
        browser.wait_for_worker.assert_called_once_with("worker0")
        browser.close.assert_called_once()

        browser.reset_mock()
        browser.wait.side_effect = ["composer toggle", "delivery entry", WaitTimeout("mismatched delivery")]
        with self.assertRaises(WaitTimeout):
            observe_lost_admission(instance, attempt, "feature")
        browser.wait_for_worker.assert_not_called()
        browser.close.assert_called_once()

    def test_composer_click_waits_out_interception_and_does_not_repeat_an_unknown_click(self):
        attempt = dict(handoffId="fixture", runId="review", attempt="a0", callId="c0", workerId="worker0",
                       state="completed", phase="Review", title="Review: feature")
        for error in ("element click intercepted", "unknown error", None):
            with self.subTest(error=error):
                browser = Chrome.__new__(Chrome)
                browser.port, browser.session = 1234, "/session/fixture"
                browser.deadline = time.monotonic() + 10
                browser.close = Mock()
                def element(name):
                    return {bb_rendered_decision.ELEMENT_KEY: name}
                responses = [(200, element("toggle")), (200, None), (200, element("entry")),
                             (400, {"error": error, "message": "fixture@example.invalid"}) if error else (None, None)]
                if error == "element click intercepted":
                    responses += [(200, element("ready-entry")), (200, None), (200, True),
                                  (200, element("worker")), (200, None), (200, True)]
                with patch("bb_rendered_decision.Chrome", return_value=browser), \
                        patch("bb_rendered_decision.saved_handoff", return_value={"acceptances": [
                            {"run": "review", "result": {"destination": "next"}}]}), \
                        patch("bb_rendered_decision.HTTPConnection") as connection:
                    wire = connection.return_value
                    wire.getresponse.side_effect = [
                        SimpleNamespace(status=status, read=lambda value=value: json.dumps({"value": value})) if status
                        else RemoteDisconnected("fixture@example.invalid")
                        for status, value in responses
                    ]
                    if error == "element click intercepted":
                        observe_lost_admission(SimpleNamespace(bb=Mock()), attempt, "feature")
                        clicks = [call.args[1] for call in wire.request.call_args_list if call.args[1].endswith("/click")]
                        self.assertEqual([path.split("/")[-2] for path in clicks],
                                         ["toggle", "entry", "ready-entry", "worker"])
                    else:
                        with self.assertRaises(RuntimeError) as raised:
                            observe_lost_admission(SimpleNamespace(bb=Mock()), attempt, "feature")
                        self.assertNotIn("fixture@example.invalid", str(raised.exception))
                    self.assertEqual(wire.request.call_count, len(responses))
                    browser.close.assert_called_once()

    @patch("bb_rendered_decision.saved_handoff", return_value={"acceptances": [{"run": "review", "result": {"destination": "next"}}]})
    @patch("bb_rendered_decision.observation_state")
    def test_held_apply_is_checked_after_reload_without_a_worker_link(self, state, handoff):
        attempts = [dict(handoffId="fixture", runId="review", attempt="a0", callId="c0", workerId="worker0",
                         state="completed", phase="Review", title="Review: feature"),
                    dict(handoffId="fixture", runId="apply", attempt="a1", callId="c1", workerId=None,
                         state="held", phase="Apply", title="Apply: feature")]
        with patch("bb_rendered_decision.Chrome") as chrome, \
                patch("bb_rendered_decision.history_count", return_value=1) as history:
            browser, instance = chrome.return_value, SimpleNamespace(bb=Mock())
            self.assertEqual(RenderedDecision.observe_widget(instance, "held", attempts), 1)
            browser.request.assert_called_once_with("POST", "/refresh", {})
            expected = history.call_args.args[1]
            self.assertEqual([(row["heading"], row["link"], row["labels"]) for row in expected],
                             [("Review", True, ["Passed"]), ("Apply", False, ["Worker attachment unverified"])])
            self.assertEqual(history.call_count, 2)
            script = "".join(str(call.args[0]) for call in browser.wait.call_args_list)
            self.assertIn("Stop worker", script)
            self.assertIn("links(apply).length === 0", script)
            browser.wait_for_worker.assert_not_called()
            browser.close.assert_called_once()

    def test_labels_come_from_saved_state_and_typed_outcomes(self):
        run = lambda phase, state="completed", title=None: dict(phase=phase, state=state, title=title or phase + ": x", workerId="w")
        self.assertEqual(row_labels(run("Verify"), "next"), ["Passed"])
        self.assertEqual(row_labels(run("Apply", title="Repair: x"), "next"), ["Updated"])
        self.assertEqual(row_labels(dict(run("Revise", state="reserved"), workerId=None, diagnostic="fixture"), None),
                         ["Couldn’t start agent"])
        self.assertEqual(row_labels(run("Verify"), "iterate"), ["Fix needed"])
        self.assertEqual(row_labels(run("Apply"), "iterate"), ["Needs another pass"])
        self.assertEqual(row_labels(run("Review"), "escalate"), ["Needs owner attention"])
        # A bare completion is not a result.
        self.assertNotIn("Passed", row_labels(run("Verify"), None))
        self.assertEqual(heading(run("Revise")), "Review")
        self.assertEqual(heading(run("Apply", title="Repair: x")), "Verify")
        self.assertEqual(heading(run("Apply")), "Apply")
        chain = [dict(run("Verify"), runId="check"),
                 dict(run("Apply", title="Repair: x"), runId="fix", predecessor="check"),
                 dict(run("Verify"), runId="recheck", predecessor="fix"),
                 dict(run("Verify"), runId="retry", predecessor="recheck")]
        handoff = {"acceptances": [{"run": "check", "result": {"destination": "iterate"}},
                                  {"run": "fix", "result": {"destination": "next"}}]}
        self.assertEqual([row["name"] for row in expected_rows(chain, handoff)],
                         ["Check implementation", "Fix findings", "Verify fix", "Check implementation"])

    def test_released_archive_label_uses_the_handoff_over_packaged_attempts(self):
        earlier = dict(id="archive-first", attempt="a0", call="c0", phase="Archive", title="Archive: feature",
                       completion={"kind": "completed"}, attachment={"workerId": "worker0"})
        final = dict(earlier, id="archive-final", attempt="a1", call="c1", predecessor=earlier["id"],
                     attachment={"workerId": "worker1"})
        record = dict(id="fixture", owner="thr_fixture_parent", args={"attempt": final["attempt"]},
                      executions=[earlier, final], outcome={"kind": "success", "intentId": "fixture-intent"}, closed=True)
        instance = SimpleNamespace(trial_parent=record["owner"],
                                   loop_records=lambda owner: [dict(record, id="other"), record])
        attempts = DisposableBB.loop_attempts(instance, record["owner"], record["id"])
        self.assertTrue(all("closeout" not in run for run in attempts))
        saved = bb_rendered_decision.saved_handoff(instance, attempts)
        self.assertEqual([row["labels"] for row in expected_rows(attempts, saved)], [["Worker finished"], ["Completed"]])
        del saved["outcome"]
        self.assertEqual([row["labels"] for row in expected_rows(attempts, saved)], [["Worker finished"], ["Worker finished"]])

    @patch("bb_rendered_decision.saved_handoff", return_value={})
    def test_navigation_cannot_change_a_decision_or_dispatch_an_extra_worker(self, handoff):
        instance = SimpleNamespace(bb=Mock(), trial_parent="parent", loop_records=Mock(), thread_events=Mock())
        attempts = [dict(handoffId="fixture", runId="review", workerId="worker", callId="call", phase="Review",
                         attempt="attempt", state="completed", title="Review: feature")]
        record = dict(id="fixture", executions=[dict(id="review")], decisions=[])
        message = dict(type="item/completed", data=dict(item=dict(type="agentMessage", text="::openspec-loop-preview")))
        for duplicate, after in ((False, dict(record, decisions=[dict(answer=True)])),
                                 (False, dict(record, executions=[dict(id="review"), dict(id="unexpected")])),
                                 (True, record)):
            instance.loop_records.side_effect = [[record], [after]]
            instance.thread_events.side_effect = [[message], [message, message] if duplicate else [message]]
            with patch("bb_rendered_decision.Chrome"), patch("bb_rendered_decision.history_count", return_value=1):
                with self.assertRaises(AssertionError):
                    RenderedDecision.observe_widget(instance, "released", attempts)

    def test_coexist_requires_its_own_enabled_instance_and_fails_closed(self):
        from bb_test_instance import DisposableBB
        with patch.object(sys, "argv", ["renderer", "--coexist", "--report", "fixture.json"]), \
                patch("bb_rendered_decision.execute") as execute, patch("builtins.print"):
            execute.return_value = dict(scenario="rendered-coexistence", status="failed",
                                        milestone="checking-isolated-stop", cleanup={})
            self.assertEqual(coexist_main(), 1)
            self.assertIs(execute.call_args.kwargs["instance_factory"], DisposableBB)
            self.assertEqual(execute.call_args.kwargs["scenario_name"], "rendered-coexistence")

    @unittest.skipUnless(sys.platform == "linux", "The rendered control uses a Linux process session")
    def test_driver_exit_does_not_leave_its_worker_or_signal_an_unrelated_session(self):
        # The child moves to another process group and ignores graceful shutdown.
        script = """
import os, signal, time
if os.fork():
    os._exit(0)
os.setpgrp()
signal.signal(signal.SIGTERM, signal.SIG_IGN)
signal.alarm(15)
print(os.getpid(), flush=True)
time.sleep(20)
"""
        browser = Chrome.__new__(Chrome)
        browser.session = ""
        with subprocess.Popen([sys.executable, "-c", script], start_new_session=True,
                              stdout=subprocess.PIPE, text=True) as driver, \
                subprocess.Popen(["sleep", "15"], start_new_session=True) as unrelated:
            browser.process = driver
            try:
                self.assertTrue(select.select([driver.stdout], [], [], 3)[0])
                worker = int(driver.stdout.readline())
                child = os.pidfd_open(worker)
                try:
                    self.assertEqual(driver.wait(3), 0)
                    # Restrict the inventory to the control processes even on hosts with a shared /proc.
                    with patch("bb_rendered_decision.os.listdir", return_value=list(map(str, (driver.pid, worker, unrelated.pid)))):
                        browser.close()
                        browser.close()
                    self.assertTrue(select.select([child], [], [], 0)[0])
                    self.assertIsNone(unrelated.poll())
                finally:
                    if not select.select([child], [], [], 0)[0]:
                        signal.pidfd_send_signal(child, signal.SIGKILL)
                        select.select([child], [], [], 3)
                    os.close(child)
            finally:
                unrelated.kill()
                unrelated.wait(3)

    def test_every_browser_script_compiles_with_the_shared_prelude(self):
        """Each script runs after DOM in one function body, so a repeated const name is a SyntaxError."""
        tree = ast.parse(Path(bb_rendered_decision.__file__).read_text())
        scripts = [node.args[0].value for node in ast.walk(tree)
                   if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "wait"
                   and node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str)]
        self.assertGreater(len(scripts), 10)
        driver = "let bad = []; for (const s of JSON.parse(process.argv[1])) { try { new Function(s); } catch (e) { bad.push(e.message + ' :: ' + s.slice(-200)); } } console.log(JSON.stringify(bad));"
        result = subprocess.run(["node", "-e", driver, json.dumps([bb_rendered_decision.DOM + s for s in scripts])],
                                capture_output=True, text=True, timeout=30, check=True)
        self.assertEqual(json.loads(result.stdout), [])

    def test_coexistence_navigation_script_waits_for_the_unrendered_preview(self):
        """Before the Review row renders, the script returns false instead of throwing."""
        tree = ast.parse(Path(bb_rendered_decision.__file__).read_text())
        script, = [node.args[0].value for node in ast.walk(tree)
                   if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "wait"
                   and node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str)
                   and 'const review = section(preview, "Review")' in node.args[0].value]
        driver = ("const document = {querySelectorAll: () => []};"
                  "const f = new Function('document', 'arguments_', process.argv[1].replace(/arguments\\[0\\]/g, 'arguments_'));"
                  "console.log(JSON.stringify(f(document, 'Title')));")
        result = subprocess.run(["node", "-e", driver, bb_rendered_decision.DOM + script],
                                capture_output=True, text=True, timeout=30)
        self.assertEqual((result.returncode, result.stdout.strip()), (0, "false"), result.stderr)

    def test_running_row_requires_the_running_heading_and_a_visible_timer(self):
        browser = Mock()
        rows = [dict(heading="Verify", name="Fix findings", labels=[""], link=True, running=True)]
        bb_rendered_decision.check_panel_history(browser, rows, [], previews=0)
        script, *args = browser.wait.call_args.args
        driver = """
            const { createWindow } = require("domino");
            const [source, args] = JSON.parse(process.argv[1]);
            const evaluate = new Function(source);
            const { document, HTMLElement } = createWindow();
            globalThis.document = document;
            HTMLElement.prototype.getClientRects = function () { return this.hidden ? [] : [{}]; };
            Object.defineProperties(HTMLElement.prototype, {
                ariaLabel: { get() { return this.getAttribute("aria-label"); } },
                dataset: { get() { return { loopPhase: this.getAttribute("data-loop-phase") }; } },
            });
            function matches(status, tone, duration) {
                document.body.innerHTML = `
                    <section aria-label="OpenSpec Loop delivery details">
                        <div data-loop-phase="Review"><strong data-loop-phase-name>Review</strong></div>
                        <div data-loop-phase="Apply"><strong data-loop-phase-name>Apply</strong></div>
                        <details data-loop-phase="Verify">
                            <summary><strong data-loop-phase-name>Verify</strong><small data-loop-phase-status>${status}</small></summary>
                            <div data-loop-attempt>
                                <button class="agent ${tone}" aria-label="Open worker for Fix findings">
                                    <span data-loop-task>Fix findings</span><small data-loop-outcome></small>${duration}
                                </button>
                            </div>
                        </details>
                        <div data-loop-phase="Archive"><strong data-loop-phase-name>Archive</strong></div>
                    </section>`;
                return evaluate(...args);
            }
            const timer = "<time>46s</time>";
            console.log(JSON.stringify([
                matches("Running", "live", timer),
                matches("Planned", "plan", ""),
                matches("Planned", "live", timer),
                matches("Running", "live", ""),
                matches("Running", "live", "<time hidden>46s</time>"),
                matches("Running", "plan", timer),
            ]));
        """
        result = subprocess.run(["node", "-e", driver, json.dumps([bb_rendered_decision.DOM + script, args])],
                                cwd=Path(__file__).resolve().parents[1], capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), [True, False, False, False, False, False])

    def test_browser_wait_expiry_reports_the_exact_view(self):
        for released in (False, True):
            with self.subTest(released=released), tempfile.TemporaryDirectory() as temp:
                runs = [dict(phase=phase, runId=phase) for phase in ("Review", "Apply", "Verify")]
                if released:
                    runs.append(dict(phase="Archive", runId="Archive"))
                run = runs[-1]["runId"]
                report = dict(cleanup={}, revision={}, deliveryCounts={})
                events = [dict(action="parent-report", thread="parent", handoff="fixture", notification=run,
                               runId=run, phase=run, checkoutReleased=released)]
                browser = Chrome.__new__(Chrome)
                browser.request = Mock(return_value=None)
                browser.deadline = time.monotonic() + 10
                instance = SimpleNamespace(root=Path(temp), loop_attempts=Mock(return_value=runs),
                    observe_widget=lambda *_: browser.wait("return false;"), submit_decision=Mock())
                driver = ScriptedDelivery(instance, report, 10, lambda _: events)
                driver.parent, driver.handoff, driver.run = "parent", "fixture", run
                driver.runs.add(run)
                driver.wait_name = "assertions" if released else "decision-idle"
                driver.wait = Mock()
                driver.completion = Mock(return_value=dict(notice="fixture"))
                trial = DecisionTrial("idle", driver, lambda name, passed: self.assertTrue(passed, name))
                trial.ids = ["form"]
                trial.collect = Mock(return_value={})
                if released:
                    trial.summary.update(receipts=1, resolutions=1, resumptions=1, humanResponses=0, scriptedResponses=1)
                    report["deliveryCounts"].update(nativeInteractions=0, interventionCount=0,
                                                    scriptedOwnerInputs=0, humanInputs=0)
                with patch("bb_rendered_decision.until", lambda fn, timeout: until(fn, timeout=0)), \
                        self.assertRaises(WaitTimeout) as expired:
                    if released:
                        trial.verify_release(runs, dict(observedApprovals=0, count=0), True)
                    else:
                        trial.submit()
                driver.freeze(expired.exception)
                instance.submit_decision.assert_not_called()
                summary = failure_summary(report)
                self.assertEqual(summary["delivery"]["checkoutReleased"], released)
                if released:
                    self.assertEqual(summary["deliveryCounts"]["interventionCount"], 1)
                    self.assertEqual(summary["deliveryCounts"]["scriptedOwnerInputs"], 1)
                    for key in ("receipts", "resolutions", "resumptions"):
                        self.assertEqual(report["decision"][key], 1)
                self.assertEqual((summary["delivery"]["wait"], summary["delivery"]["category"]),
                                 ("rendered-release" if released else "rendered-decision", "timeout"))
