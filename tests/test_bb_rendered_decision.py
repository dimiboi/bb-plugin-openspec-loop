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
from bb_rendered_decision import Chrome
from bb_scripted_delivery import ScriptedDelivery
from bb_test_instance import WaitTimeout, until
from bb_trial import failure_summary


class RenderedDecisionTests(unittest.TestCase):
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
