"""Observe scripted deliveries in the disposable BB client and submit the idle Verify choice."""
import argparse
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import select
import shutil
import signal
import subprocess
import sys
import time

from bb_test_instance import DisposableBB, TrialBB, bounded_cli, fixture_events, port, stop_on_signals, time_left, until
from bb_scripted_delivery import assistant_messages
from bb_trial import configure_greeting_fixture, execute, main, require


# Keep the transcript and response in the disposable browser. Return only
# observations or WebDriver element references to the driver.
DOM = """
const one = (root, selector) => {
  const matches = root?.querySelectorAll(selector);
  return matches?.length === 1 && matches[0].getClientRects().length ? matches[0] : null;
};
const preview = one(document, 'section[aria-label="OpenSpec Loop preview"]');
const panel = one(document, 'section[aria-label="OpenSpec Loop delivery details"]');
const formSelector = 'section[data-question-form][aria-label="OpenSpec Loop decision"]';
const form = one(document, formSelector);
const button = (root, label) => [...(root?.querySelectorAll("button") ?? [])]
  .find(b => b.innerText.trim() === label && b.getClientRects().length);
const submit = button(form, "Submit answer");
"""


def stop_session(session, sig):
    """Signal only live members of the private session, even across process groups."""
    alive = False
    for name in os.listdir("/proc"):
        if not name.isdecimal():
            continue
        pid = int(name)
        try:
            if os.getsid(pid) != session:
                continue
            fd = os.pidfd_open(pid)
            try:
                # Check membership after pinning the PID. Exited children awaiting init are already stopped.
                if os.getsid(pid) == session and not select.select([fd], [], [], 0)[0]:
                    signal.pidfd_send_signal(fd, sig)
                    alive = True
            finally:
                os.close(fd)
        except ProcessLookupError:
            continue
    return not alive


class Chrome:
    """One local W3C session with a private profile and the normal Chrome sandbox."""

    def __init__(self, instance, stage):
        print("Starting Chrome for the rendered control", flush=True)
        binary = shutil.which("google-chrome")
        if not binary or not shutil.which("chromedriver"):
            raise RuntimeError("Chrome and ChromeDriver are required")
        self.deadline = time.monotonic() + 75
        self.port = port()
        self.session = ""
        profile = instance.root / ("browser-" + stage)
        profile.mkdir()
        self.process = subprocess.Popen(["chromedriver", f"--port={self.port}"], cwd=profile,
            env=dict(PATH=os.environ["PATH"], HOME=str(profile), TMPDIR=str(profile)),
            start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        instance.add_cleanup(self.close)
        until(lambda: self.request("GET", "/status")["ready"], timeout=8)
        options = dict(binary=binary,
                       args=["--headless", "--window-size=1600,1200", "--remote-debugging-pipe",
                             "--disable-background-networking", "--disable-dev-shm-usage"])
        caps = {"browserName": "chrome", "goog:chromeOptions": options, "timeouts": {"pageLoad": 25000}}
        self.session = "/session/" + self.request("POST", "/session", {"capabilities": {"alwaysMatch": caps}})["sessionId"]
        print("Opening the owning conversation", flush=True)
        self.owner(instance)

    def visit_worker(self, element, worker):
        self.action(element)
        self.wait('return location.pathname.endsWith("/threads/" + arguments[0]);', worker)

    def owner(self, instance):
        self.request("POST", "/url", {"url": f"{instance.url}/projects/{instance.project_id}/threads/{instance.trial_parent}"})

    def request(self, method, path, body=None):
        timeout = 5 if method == "DELETE" else min(30, time_left(self.deadline))
        connection = HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        try:
            connection.request(method, self.session + path, json.dumps(body) if body is not None else None,
                               {"Content-Type": "application/json"})
            response = connection.getresponse()
            if response.status != 200:
                raise RuntimeError("WebDriver command failed")
            return json.load(response)["value"]
        finally:
            connection.close()

    def wait(self, script, *args):
        return until(lambda: self.request("POST", "/execute/sync", {"script": DOM + script, "args": args}),
                     timeout=min(20, time_left(self.deadline)))

    def action(self, element, text=None):
        path = "/element/" + element["element-6066-11e4-a52e-4f735466cecf"]
        if text is None:
            self.request("POST", path + "/click", {})
        else:
            self.request("POST", path + "/value", {"text": text})

    def close(self):
        if self.process is None:
            return
        try:
            if self.process.poll() is None and self.session:
                self.request("DELETE", "")
        finally:
            # A browser can change process group and outlive ChromeDriver.
            started = time.monotonic()
            def stopped():
                sig = signal.SIGTERM if time.monotonic() - started < 1 else signal.SIGKILL
                return stop_session(self.process.pid, sig)
            until(stopped, timeout=5)
            self.process.wait(1)
            self.process = None


TRIGGERS = {"start": "Parent start", "resume": "Parent resume",
            "advance": "Parent advance", "delegated": "Delegated transition"}


def history_count(browser, expected):
    browser.action(browser.wait('return button(preview, "Open in right panel");'))
    return browser.wait("""
        if (!preview || !panel) return false;
        const history = one(panel, "details");
        if (!history) return false;
        history.open = true;
        const rows = [...history.querySelectorAll("li")];
        const expected = arguments[0];
        if (rows.length !== expected.length || !expected.every((run, i) =>
            [run.runId, run.attempt, run.callId, run.trigger, run.authority].every(id => rows[i].innerText.includes(id)) &&
            one(rows[i], "button[aria-label]")?.ariaLabel === "Open worker thread " + run.workerId))
          return false;
        return document.querySelectorAll('section[aria-label="OpenSpec Loop preview"]').length;
    """, expected)


def observation_state(instance, attempts, deadline):
    owner = instance.trial_parent
    record, = (r for r in instance.loop_records(owner) if r["id"] == attempts[-1]["handoffId"])
    assert [r["id"] for r in record["executions"]] == [row["runId"] for row in attempts]
    messages = assistant_messages(instance.thread_events(owner, deadline))
    assert sum(m["data"]["item"]["text"].count("::openspec-loop-preview") for m in messages) == 1
    return record.get("decisions", [])


def check_selection(browser, selected, current):
    browser.wait("""
        const row = one(preview, 'section[aria-label="Selected attempt"]');
        return row?.innerText.includes(arguments[0]) && preview.innerText.includes(arguments[1]);
    """, selected, current)


class RenderedDecision(TrialBB):
    def observe_widget(self, stage, attempts):
        assert stage in ("decision", "repair", "released")
        selection = getattr(self, "repair_selection", None)
        if selection:
            # Keep the selected failed attempt open across live successor dispatch.
            assert stage == "released"
            browser = self.browser
            browser.deadline = time.monotonic() + 75
        else:
            self.bb("settings", "general", "onboardingCompletedAt", '"2026-01-01T00:00:00.000Z"')
            browser = self.browser = Chrome(self, stage)
        before = observation_state(self, attempts, browser.deadline)
        expected = [dict(runId=row["runId"], attempt=row["attempt"], callId=row["callId"],
                         workerId=row["workerId"], trigger=TRIGGERS[row["trigger"]],
                         authority="Continuation granted" if row["continuePhases"] else "Explicit parent control")
                    for row in attempts]
        for refreshed in (False, True):
            if refreshed:
                print("Reloading the owning conversation", flush=True)
                browser.request("POST", "/refresh", {})
            print("Checking one matching preview, ordered attempts and worker links", flush=True)
            browser.wait("return preview?.innerText.includes(arguments[0]);", expected[-1]["runId"])
            if stage == "decision":
                browser.wait("""
                    return preview?.innerText.includes("Checkout held") && !!button(preview, "Answer")
                        && form?.textContent.includes(arguments[0]) && submit?.disabled && !form.querySelector("input:checked");
                """, expected[-1]["attempt"])
            elif stage == "repair":
                browser.wait('return preview?.innerText.includes("Checkout held") && !document.querySelector(formSelector);')
            else:
                browser.wait("""
                    return preview?.innerText.includes("Archive confirmed") && preview.innerText.includes("Checkout released")
                        && !document.querySelector(formSelector);
                """)
            if selection:
                check_selection(browser, selection, expected[-1]["runId"])
            count = history_count(browser, expected)
        if stage == "decision":
            assert observation_state(self, attempts, browser.deadline) == before
            return count  # Keep the composer in the same session through submission.
        print("Following an exact earlier worker and returning to its attempt", flush=True)
        index = next(i for i, row in enumerate(attempts) if row["state"] == "failed") if stage == "repair" else 0
        target = expected[index]
        browser.action(browser.wait("""
            return button(panel?.querySelectorAll("details li")[arguments[0]], "Select attempt");
        """, index))
        link = browser.wait("""
            const selected = one(panel, 'section[aria-label="Selected attempt"]');
            const run = arguments[0];
            const link = one(selected, "button[aria-label]");
            return [run.runId, run.attempt, run.callId].every(id => selected?.innerText.includes(id)) &&
                link?.ariaLabel === "Open worker thread " + run.workerId && link;
        """, target)
        browser.visit_worker(link, target["workerId"])
        browser.owner(self)
        check_selection(browser, target["runId"], expected[-1]["runId"])
        assert observation_state(self, attempts, browser.deadline) == before
        if stage == "repair":
            self.repair_selection = target["runId"]
        else:
            browser.close()
        return count

    def observe_decision_form(self, interaction):
        print("Matching Answer guidance to the composer and saved decision", flush=True)
        self.browser.action(self.browser.wait('return button(preview, "Answer");'))
        return self.browser.wait("""
            const p = arguments[0];
            if (!preview?.innerText.includes(p.decision) || !submit?.disabled || form.querySelector("input:checked"))
              return false;
            const fields = [p.handoff, p.run, p.attempt, p.decision, p.question, p.evidence, p.consequence,
                            p.rationale, "Recommended", "Custom answer", ...p.options.flatMap(o => [o.label, o.consequence])];
            return fields.every(field => form.textContent.includes(field)) &&
                   !!one(form, 'input[type="radio"][value=""]:enabled');
        """, interaction["payload"]["data"])

    def submit_decision(self, mode, interaction, value):
        assert mode == "idle" and value["opening"] == interaction["payload"]["data"]["opening"]
        print("Submitting the scripted custom answer in the composer", flush=True)
        browser = self.browser
        browser.action(browser.wait('return one(form, \'input[type="radio"][value=""]:enabled\');'))
        browser.action(browser.wait('return one(form, "textarea");'), value["text"])
        browser.action(browser.wait("""
            return !submit?.disabled && one(form, "textarea")?.value === arguments[0] && submit;
        """, value["text"]))
        browser.wait("return !document.querySelector(formSelector);")
        browser.close()
        print("The composer closed and Chrome exited", flush=True)


def coexist(instance, report, timeout):
    """The one browser control where an ordinary workflow must also be running."""
    deadline = time.monotonic() + timeout
    root = instance.root
    report["deliveryCounts"] = {}  # No greeting delivery transcript in this Stop control.
    configure_greeting_fixture(instance)

    def bb(*args, **kwargs):
        return bounded_cli(instance.bb, deadline, *args, **kwargs)

    def worker(action):
        return until(lambda: next((e["thread"] for e in fixture_events(root) if e["action"] == action), None),
                     timeout=min(45, time_left(deadline)))

    bb("settings", "general", "onboardingCompletedAt", '"2026-01-01T00:00:00.000Z"')
    for flag in ("review-only", "pause-first", "pause-ordinary"):
        (root / flag).touch()
    try:
        report["milestone"] = "starting-coexisting-workers"
        result = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
                    "--machine", instance.machine["id"], "--provider", "acp-loop-fixture", "--model", "fixture",
                    "--prompt", "LOOP_FIXTURE_START")
        owner = instance.trial_parent = result.get("thread", result)["id"]
        bb("thread", "wait", owner, "--status", "idle", "--timeout", "45s")
        context = {"BB_THREAD_ID": owner, "BB_ENVIRONMENT_ID": bb("thread", "show", owner)["environment"]["id"]}
        loop_worker = worker("cleared")
        run, = instance.loop_attempts(owner)
        require(report, "loopReviewRunning", run["workerId"] == loop_worker and run["phase"] == "Review"
                and run["state"] == "running")
        script = """
            export const meta = { name: "ordinary-fixture", description: "Observe an isolated test worker",
                                  phases: [{title: "Check"}] };
            return await agent("COEXIST_WORKER", {phase: "Check", label: "Independent fixture",
                provider: "acp-loop-fixture", model: "fixture", reasoningLevel: "medium"});
        """
        workflow = bb("workflows", "run", "--script", script, context=context)["runId"]
        # BB's CLI returns a run ID. Display that real run in the registered Workflows preview.
        (root / "ordinary").write_text('::workflow-preview{run="' + workflow + '"}')
        bb("thread", "tell", owner, "COEXIST_RECEIPT")
        bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s")
        ordinary_worker = worker("coexist-worker")
        require(report, "distinctWorkers", ordinary_worker != loop_worker)
        report["milestone"] = "checking-workflow-navigation"
        browser = Chrome(instance, "coexist")
        browser.deadline = min(browser.deadline, deadline)
        browser.action(browser.wait("""
            const links = [...document.querySelectorAll("button")].filter(b =>
                b.innerText.trim() === "Open in right panel" && b.getClientRects().length && !preview?.contains(b));
            return preview?.innerText.includes(arguments[0]) && links.length === 1 && links[0];
        """, run["runId"]))
        browser.visit_worker(browser.wait("""
            let scope = button(document, "Stop workflow");
            while (scope && !scope.innerText.includes("Independent fixture")) scope = scope.parentElement;
            return [...(scope?.querySelectorAll('button') ?? [])]
                .find(b => b.innerText.startsWith("Independent fixture") && b.getClientRects().length);
        """), ordinary_worker)
        browser.owner(instance)
        report["milestone"] = "checking-loop-navigation"
        browser.visit_worker(browser.wait("""
            const link = button(preview, "Open worker");
            return link?.ariaLabel === "Open worker thread " + arguments[0] && link;
        """, loop_worker), loop_worker)
        browser.owner(instance)
        report["milestone"] = "checking-isolated-stop"
        browser.action(browser.wait('return button(preview, "Open in right panel");'))
        browser.action(browser.wait("""
            return panel?.innerText.includes(arguments[0]) && button(panel, "Stop worker");
        """, run["runId"]))
        browser.wait("""
            return preview?.innerText.includes("Interrupted") && panel?.innerText.includes("Interrupted")
                && !button(panel, "Stop worker");
        """)
        browser.close()
        stopped, = instance.loop_attempts(owner)
        require(report, "onlyLoopInterrupted", stopped["runId"] == run["runId"] and stopped["state"] == "interrupted"
                and bb("workflows", "status", workflow, context=context)["status"] == "running")
        (root / "pause-ordinary").unlink()
        until(lambda: bb("workflows", "status", workflow, context=context)["status"] == "succeeded",
              timeout=min(45, time_left(deadline)))
        report["milestone"] = "independent-workflow-succeeded"
        report["status"] = "passed"
    finally:
        for flag in ("pause-first", "pause-ordinary"):
            (root / flag).unlink(missing_ok=True)


def coexist_main():
    parser = argparse.ArgumentParser(description=coexist.__doc__)
    parser.add_argument("--coexist", action="store_true", required=True)
    parser.add_argument("--source", type=Path, default=Path.cwd())
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()
    if not 10 <= args.timeout <= 300:
        parser.error("--timeout must be between 10 and 300 seconds")
    report = execute(args.source, args.report, timeout=args.timeout, instance_factory=DisposableBB,
                     scenario=coexist, scenario_name="rendered-coexistence")
    print(json.dumps({key: report[key] for key in ("scenario", "status", "milestone", "cleanup")}))
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    if (os.environ.get("LOOP_RENDERED_DECISION") != "1" or os.readlink("/proc/self") != str(os.getpid())
            or Path("/proc/1/comm").read_text().strip() != "docker-init"):
        raise SystemExit("Run the rendered decision through the isolated verification wrapper.")
    stop_on_signals()
    raise SystemExit(coexist_main() if "--coexist" in sys.argv else main(rendered_idle=RenderedDecision))
