"""Offline failure controls. No BB, Chrome or WebDriver service is started."""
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
from bb_rendered_decision import Chrome, RenderedDecision, coexist_main
from bb_scripted_delivery import ScriptedDelivery
from bb_test_instance import WaitTimeout, until
from bb_trial import failure_summary


class RenderedDecisionTests(unittest.TestCase):
    @patch("bb_rendered_decision.observation_state")
    def test_reload_and_worker_navigation_require_matching_history(self, state):
        attempts = [dict(runId=str(i), attempt="attempt" + str(i), callId="call" + str(i),
                         workerId="worker" + str(i), state=state, continuePhases=True,
                         trigger="start" if not i else "delegated")
                    for i, state in enumerate(("completed", "failed", "running"))]
        for stage, worker in (("released", "worker0"), ("repair", "worker1"), ("decision", None)):
            with self.subTest(stage=stage), patch("bb_rendered_decision.Chrome") as chrome, \
                    patch("bb_rendered_decision.history_count", return_value=1) as history:
                browser, instance = chrome.return_value, SimpleNamespace(bb=Mock())
                self.assertEqual(RenderedDecision.observe_widget(instance, stage, attempts), 1)
                browser.request.assert_called_once_with("POST", "/refresh", {})
                self.assertEqual(history.call_count, 2)
                self.assertEqual(history.call_args_list[0], history.call_args_list[1])
                expected = history.call_args.args[1]
                self.assertEqual(expected[1]["trigger"], "Delegated transition")
                self.assertEqual(expected[1]["authority"], "Continuation granted")
                if worker:
                    browser.visit_worker.assert_called_once_with(browser.wait.return_value, worker)
                    browser.owner.assert_called_once_with(instance)
                    if stage == "repair":
                        browser.close.assert_not_called()
                        RenderedDecision.observe_widget(instance, "released", attempts)
                        chrome.assert_called_once_with(instance, "repair")
                        self.assertEqual(history.call_count, 4)
                        self.assertEqual(browser.visit_worker.call_count, 2)
                    browser.close.assert_called_once()
                else:
                    browser.visit_worker.assert_not_called()
                    browser.close.assert_not_called()

        with patch("bb_rendered_decision.Chrome") as chrome, \
                patch("bb_rendered_decision.history_count", side_effect=[1, WaitTimeout("mismatch")]):
            with self.assertRaises(WaitTimeout):
                RenderedDecision.observe_widget(instance, "released", attempts)
            chrome.return_value.visit_worker.assert_not_called()

    def test_navigation_cannot_change_a_decision_or_dispatch_an_extra_worker(self):
        instance = SimpleNamespace(bb=Mock(), trial_parent="parent", loop_records=Mock(), thread_events=Mock())
        attempts = [dict(handoffId="fixture", runId="review", workerId="worker", callId="call",
                         attempt="attempt", trigger="start", continuePhases=True)]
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
