"""Submit the scripted idle Verify choice through the disposable BB composer."""
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import select
import shutil
import signal
import subprocess
import time

from bb_test_instance import TrialBB, port, stop_on_signals, time_left, until
from bb_trial import main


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
        print("Starting Chrome for the rendered decision", flush=True)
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


class RenderedDecision(TrialBB):
    def observe_widget(self, stage, attempts):
        assert stage in ("decision", "released")
        if stage == "decision":
            print("Checking the held Verify choice", flush=True)
            self.bb("settings", "general", "onboardingCompletedAt", '"2026-01-01T00:00:00.000Z"')
        else:
            print("Checking the released delivery", flush=True)
        browser = self.browser = Chrome(self, stage)
        expected = [{k: row[k] for k in ("attempt", "runId", "callId", "workerId")} for row in attempts]
        print("Waiting for one matching preview", flush=True)
        browser.wait("return preview?.innerText.includes(arguments[0]);", expected[-1]["runId"])
        if stage == "decision":
            print("Waiting for one unanswered composer form", flush=True)
            browser.wait("""
                return form?.textContent.includes(arguments[0]) && submit?.disabled && !form.querySelector("input:checked");
            """, expected[-1]["attempt"])
            print("Reloading and checking the held preview and Answer action", flush=True)
            browser.request("POST", "/refresh", {})
            browser.wait("""
                return preview?.innerText.includes(arguments[0]) && preview.innerText.includes("Checkout held")
                    && !!form && !!button(preview, "Answer");
            """, expected[-1]["runId"])
        else:
            print("Checking rendered archive confirmation and checkout release", flush=True)
            browser.wait("""
                return preview?.innerText.includes("Archive confirmed") && preview.innerText.includes("Checkout released")
                    && !document.querySelector(formSelector);
            """)
        print("Checking ordered attempt history and worker links", flush=True)
        browser.action(browser.wait('return button(preview, "Open in right panel");'))
        count = browser.wait("""
            if (!preview || !panel) return false;
            const history = one(panel, "details");
            if (!history) return false;
            history.open = true;
            const rows = [...history.querySelectorAll("li")];
            const expected = arguments[0];
            if (rows.length !== expected.length || !expected.every((run, i) =>
                [run.runId, run.attempt, run.callId].every(id => rows[i].innerText.includes(id)) &&
                one(rows[i], "button[aria-label]")?.ariaLabel === "Open worker thread " + run.workerId))
              return false;
            return document.querySelectorAll('section[aria-label="OpenSpec Loop preview"]').length;
        """, expected)
        if stage == "released":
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


if __name__ == "__main__":
    if (os.environ.get("LOOP_RENDERED_DECISION") != "1" or os.readlink("/proc/self") != str(os.getpid())
            or Path("/proc/1/comm").read_text().strip() != "docker-init"):
        raise SystemExit("Run the rendered decision through the isolated verification wrapper.")
    stop_on_signals()
    raise SystemExit(main(rendered_idle=RenderedDecision))
