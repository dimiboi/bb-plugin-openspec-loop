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


ELEMENT_KEY = "element-6066-11e4-a52e-4f735466cecf"


# Keep the transcript and response in the disposable browser. Return only
# observations or WebDriver element references to the driver.
DOM = r"""
const one = (root, selector) => {
  const matches = root?.querySelectorAll(selector);
  return matches?.length === 1 && matches[0].getClientRects().length ? matches[0] : null;
};
const previewSelector = 'section[aria-label="OpenSpec Loop preview"]';
const preview = one(document, previewSelector);
const panel = one(document, 'section[aria-label="OpenSpec Loop delivery details"]');
const formSelector = 'section[data-question-form][aria-label="OpenSpec Loop decision"]';
const form = one(document, formSelector);
const button = (root, label) => [...(root?.querySelectorAll("button") ?? [])]
  .find(b => b.innerText.trim() === label && b.getClientRects().length);
const openLoopPanel = () => one(preview, "header button[data-loop-open-panel]");
const submit = button(form, "Submit answer");
const headings = ["Review", "Apply", "Verify", "Archive"];
const sections = root => [...(root?.querySelectorAll("[data-loop-phase]") ?? [])];
const section = (root, heading) => sections(root).find(d => d.dataset.loopPhase === heading);
const attempts = root => [...(root?.querySelectorAll("[data-loop-attempt]") ?? [])];
const task = row => row?.querySelector("[data-loop-task]")?.textContent;
const links = li => [...(li?.querySelectorAll('button[aria-label^="Open worker for "]') ?? [])];
const hasRunningTimer = (phase, row) => {
    const timer = row?.querySelector(".agent.live time");
    return phase?.querySelector("summary [data-loop-phase-status]")?.textContent === "Running" &&
        !!timer?.getClientRects().length && /^(?:\d+h )?(?:\d+m )?\d+s$/.test(timer.textContent);
};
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


class WebDriverError(RuntimeError):
    # These responses reject the click before delivering it to the page.
    REJECTED_CLICKS = ("element click intercepted", "element not interactable", "stale element reference")

    def __init__(self, code=None):
        self.code = code if code in self.REJECTED_CLICKS else "other"
        super().__init__("WebDriver command failed")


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
        self.wait_for_worker(worker)

    def wait_for_worker(self, worker):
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
                try:
                    reply = json.load(response)
                except (OSError, ValueError) as error:
                    raise WebDriverError() from error
                value = reply.get("value") if isinstance(reply, dict) else None
                raise WebDriverError(value.get("error") if isinstance(value, dict) else None)
            return json.load(response)["value"]
        finally:
            connection.close()

    def wait(self, script, *args, click=False):
        def ready():
            result = self.request("POST", "/execute/sync", {"script": DOM + script, "args": args})
            if not click or not result:
                return result
            try:
                self.action(result)
            except WebDriverError as error:
                if error.code not in WebDriverError.REJECTED_CLICKS:
                    raise
                # The composer card can expose a node before its animation finishes.
                # Locate it again for the next poll, since React may replace it.
                return False
            except (OSError, ValueError) as error:
                # The click may have reached the page. Prevent until() from repeating it.
                raise RuntimeError("WebDriver click response unavailable") from error
            return True

        return until(ready, timeout=min(20, time_left(self.deadline)))

    def action(self, element, text=None):
        path = "/element/" + element[ELEMENT_KEY]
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


HEADINGS = ("Review", "Apply", "Verify", "Archive")
PASSED = {"Review": "Passed", "Revise": "Updated", "Apply": "Completed", "Verify": "Passed",
          "Archive": "Archive requested"}
TASKS = {"Review": "Review plan", "Revise": "Revise plan", "Apply": "Implement change", "Verify": "Check implementation",
         "Archive": "Archive change"}
STATES = {"failed": ["Failed"], "interrupted": ["Interrupted"], "cancelled": ["Cancelled"], "running": [""],
          "queued": ["Queued"], "attached": ["Starting"], "cancelling": ["Stopping"], "deleted": ["Worker deleted"],
          "archived": ["Worker archived"], "rejected": ["Launch rejected"], "held": ["Worker attachment unverified"],
          "reserved": ["Reserved · waiting for a worker"], "dispatching": ["Reserved · waiting for a worker"]}


def heading(run):
    """The fixed heading for an attempt, from its saved phase and assignment label."""
    if run["phase"] == "Revise":
        return "Review"
    return "Verify" if run["phase"] == "Apply" and run["title"].startswith("Repair:") else run["phase"]


def row_labels(run, outcome, *, archive_confirmed=False):
    """Labels a row may show, from saved state and the saved typed outcome."""
    if run["state"] == "reserved" and not run["workerId"] and run.get("diagnostic"):
        return ["Couldn’t start agent"]
    if run["state"] != "completed":
        return STATES[run["state"]]
    if run["phase"] == "Archive" and archive_confirmed:
        return ["Completed"]
    if outcome == "escalate":
        return ["Needs owner attention"]
    if outcome == "iterate":
        return [{"Review": "Changes requested", "Verify": "Fix needed"}.get(run["phase"], "Needs another pass")]
    if outcome:
        return ["Updated" if run["phase"] == "Apply" and heading(run) == "Verify" else PASSED[run["phase"]]]
    return ["Worker finished" if run["phase"] == "Archive" else "Finished · result not accepted yet"]


def expected_rows(attempts, handoff, *, running_run=None):
    """Derive row evidence from the package's journal."""
    outcomes = {a["run"]: a["result"]["destination"] for a in handoff.get("acceptances", [])
                if not a.get("superseded") and isinstance(a.get("result"), dict) and a["result"].get("destination")}
    confirmed_attempt = handoff["args"]["attempt"] if (handoff.get("outcome") or {}).get("kind") == "success" else None
    by_id = {run["runId"]: run for run in attempts}
    rows = []
    for run in attempts:
        group, phase = heading(run), run["phase"]
        previous = by_id.get(run.get("predecessor"))
        corrected = previous and outcomes.get(previous["runId"]) == "next"
        name = TASKS[phase]
        if phase == "Apply" and group == "Verify":
            name = "Fix findings"
        elif corrected and phase == "Review" and previous["phase"] == "Revise":
            name = "Review revision"
        elif corrected and phase == "Verify" and previous["phase"] == "Apply" and heading(previous) == "Verify":
            name = "Verify fix"
        labels = row_labels(run, outcomes.get(run["runId"]),
                            archive_confirmed=confirmed_attempt is not None and run["attempt"] == confirmed_attempt)
        rows.append(dict(heading=group, name=name, labels=labels,
                         link=bool(run["workerId"]) and not run.get("workerDeleted")))
        if run["runId"] == running_run:
            rows[-1]["running"] = True
    return rows


def saved_handoff(instance, attempts):
    """Read the exact handoff independently of the rendered view."""
    record, = (r for r in instance.loop_records(instance.trial_parent) if r["id"] == attempts[-1]["handoffId"])
    return record


def hidden_ids(attempts, *extra):
    """Exact identifiers and full assignment titles omitted from the progress view."""
    return sorted({value for run in attempts for value in (run["handoffId"], run["runId"], run["attempt"], run["callId"],
                                                           run["workerId"], run["title"]) if value} | set(extra))


def history_count(browser, expected, hidden=()):
    browser.action(browser.wait("return openLoopPanel();"))
    check_panel_history(browser, expected, hidden, previews=1)
    return 1


def check_panel_history(browser, expected, hidden, *, previews):
    """Compare the rendered phase rows, outcomes and worker links with independent run evidence."""
    return browser.wait("""
        const [want, hidden, previews] = arguments;
        if (!panel || document.querySelectorAll(previewSelector).length !== previews) return false;
        if (previews && attempts(preview).length !== want.length) return false;
        if (sections(panel).map(d => d.dataset.loopPhase).join() !== headings.join()) return false;
        if (previews && sections(preview).map(d => d.dataset.loopPhase).join() !== headings.join()) return false;
        for (const name of headings) {
          const d = section(panel, name);
          const expected = want.filter(r => r.heading === name);
          if (d.querySelector("[data-loop-phase-name]")?.textContent !== name) return false;
          if (!!d.querySelector("summary") !== !!expected.length) return false;
          if (previews && !!section(preview, name).querySelector("summary") !== !!expected.length) return false;
          if (!expected.length) continue;
          d.open = true;
          const rows = attempts(d);
          if (rows.length !== expected.length) return false;
          for (let i = 0; i < rows.length; i++) {
            const [link, ...more] = links(rows[i]), row = expected[i];
            const label = rows[i].querySelector("[data-loop-outcome]")?.textContent;
            if (row.running && !hasRunningTimer(d, rows[i])) return false;
            const activeReview = row.name.startsWith("Review ") && row.labels.includes("") &&
              rows[i].querySelector(".agent.live time")?.getClientRects().length;
            if (task(rows[i]) !== row.name || (!row.labels.includes(label) && !(activeReview && label && label !== "Running")) ||
                more.length || !!link !== row.link || (link && link.ariaLabel !== "Open worker for " + row.name))
              return false;
          }
        }
        const text = (preview?.textContent ?? "") + panel.textContent + (form?.textContent ?? "");
        return !hidden.some(id => text.includes(id));
    """, expected, list(hidden), previews)


def follow_worker(browser, attempts, expected, index):
    target = expected[index]
    assert target["link"]
    position = sum(row["heading"] == target["heading"] for row in expected[:index])
    browser.wait("""
        const [target, position] = arguments;
        const row = attempts(section(panel, target.heading))[position];
        const link = row && links(row)[0];
        return task(row) === target.name && link?.ariaLabel === "Open worker for " + target.name && link.getClientRects().length && link;
    """, target, position, click=True)
    browser.wait_for_worker(attempts[index]["workerId"])


def observe_lost_admission(instance, attempt, change):
    """Recover the saved delivery from the composer when no chat preview was ever posted."""
    instance.bb("settings", "general", "onboardingCompletedAt", '"2026-01-01T00:00:00.000Z"')
    browser = Chrome(instance, "lost-admission")
    try:
        print("Expanding the composer card after the lost launch reply", flush=True)
        browser.wait("""
            if (panel || document.querySelectorAll(previewSelector).length) return false;
            return one(document, 'button[aria-label="OpenSpec Loop"][aria-expanded="false"]');
        """, click=True)
        print("Opening the saved delivery from the composer card", flush=True)
        browser.wait("""
            const toggle = one(document, 'button[aria-label="OpenSpec Loop"][aria-expanded="true"]');
            const body = document.getElementById(toggle?.getAttribute("aria-controls") ?? "");
            const entry = one(body, 'button[aria-label^="Open delivery "]');
            return entry?.ariaLabel === "Open delivery " + arguments[0] && entry;
        """, change, click=True)
        attempts = [attempt]
        expected = expected_rows(attempts, saved_handoff(instance, attempts))
        print("Checking the recovered panel against the saved Review", flush=True)
        check_panel_history(browser, expected, hidden_ids(attempts), previews=0)
        print("Following the recovered Review worker", flush=True)
        follow_worker(browser, attempts, expected, 0)
    finally:
        browser.close()


def observation_state(instance, attempts, deadline):
    owner = instance.trial_parent
    record, = (r for r in instance.loop_records(owner) if r["id"] == attempts[-1]["handoffId"])
    assert [r["id"] for r in record["executions"]] == [row["runId"] for row in attempts]
    messages = assistant_messages(instance.thread_events(owner, deadline))
    assert sum(m["data"]["item"]["text"].count("::openspec-loop-preview") for m in messages) == 1
    return record.get("decisions", [])


class RenderedDecision(TrialBB):
    def observe_widget(self, stage, attempts):
        assert stage in ("decision", "repair", "released", "held")
        persisted = getattr(self, "browser", None) if stage == "released" and getattr(self, "repair_target", None) else None
        if persisted:
            # Keep the same session across the live successor dispatch that follows the failed attempt.
            browser = persisted
            browser.deadline = time.monotonic() + 75
        else:
            self.bb("settings", "general", "onboardingCompletedAt", '"2026-01-01T00:00:00.000Z"')
            browser = self.browser = Chrome(self, stage)
        before = observation_state(self, attempts, browser.deadline)
        handoff = saved_handoff(self, attempts)
        running_run = None
        if stage == "repair":
            repair = attempts[-1]
            assert (repair["phase"] == "Apply" and heading(repair) == "Verify" and repair["state"] == "running"
                    and repair["workerId"] and repair["attempt"] == handoff["args"]["attempt"]
                    and repair["runId"] == handoff.get("boundRunId")
                    and repair.get("dispatch", {}).get("startedAt") is not None), "The current repair needs a saved turn start."
            running_run = repair["runId"]
        expected = expected_rows(attempts, handoff, running_run=running_run)
        hidden = hidden_ids(attempts)
        for refreshed in (False, True):
            if refreshed:
                print("Reloading the owning conversation", flush=True)
                browser.request("POST", "/refresh", {})
            print("Checking one matching preview, ordered phase rows and worker links", flush=True)
            browser.wait("return !!preview;")
            if stage == "decision":
                browser.wait("""
                    return preview?.textContent.includes("Waiting for your decision") && !!button(preview, "Answer")
                        && section(preview, "Verify")?.open
                        && form?.textContent.includes(arguments[0]) && submit?.disabled && !form.querySelector("input:checked");
                """, attempts[-1]["title"].split(":")[0])
            elif stage == "repair":
                browser.wait("return !document.querySelector(formSelector) && !preview?.textContent.includes('Archive confirmed');")
            elif stage == "held":
                browser.wait("return !document.querySelector(formSelector) && !preview?.textContent.includes('Archive confirmed');")
            else:
                browser.wait("""
                    return preview?.querySelector("[data-loop-state]")?.textContent === "Complete"
                        && !preview.innerText.includes("Archive confirmed") && !preview.innerText.includes("Checkout released")
                        && section(preview, "Archive")?.open === false
                        && !document.querySelector(formSelector);
                """)
            count = history_count(browser, expected, hidden)
            if stage not in ("decision", "repair", "held"):
                browser.wait("""
                    const archive = section(panel, "Archive");
                    const row = attempts(archive).at(-1);
                    const agent = row?.querySelector(".agent[aria-describedby]");
                    if (!archive?.open || !agent?.getClientRects().length) return false;
                    const evidence = row.querySelector(".loop-hint");
                    return agent.getAttribute("aria-describedby").split(" ").includes(evidence?.id) &&
                        evidence?.textContent === "Archive confirmed · Checkout released";
                """)
            if stage == "held":
                print("Checking that the held Apply has no verified worker, link or Stop", flush=True)
                browser.wait("""
                    const apply = section(panel, "Apply");
                    const previewApply = section(preview, "Apply");
                    return previewApply?.open && previewApply.querySelector("[data-loop-phase-status]")?.textContent === "Blocked"
                        && !!apply && links(apply).length === 0 &&
                        !button(panel, "Stop worker") && apply.textContent.includes("could not verify that a worker attached");
                """)
        if stage == "held":
            assert observation_state(self, attempts, browser.deadline) == before
            browser.close()
            return count
        if stage == "decision":
            assert attempts[-1]["phase"] == "Verify"
            self.decision_worker = (attempts[-1]["runId"], attempts[-1]["workerId"])
            indices = [len(attempts) - 1]
        elif stage == "repair":
            indices = [next(i for i, row in enumerate(attempts) if row["state"] == "failed")]
        else:
            indices = [0]
            if decision_worker := getattr(self, "decision_worker", None):
                verify = [i for i, row in enumerate(attempts) if row["phase"] == "Verify"]
                assert len(verify) >= 2
                assert (attempts[verify[0]]["runId"], attempts[verify[0]]["workerId"]) == decision_worker
                indices.extend(verify)
        for index in indices:
            print(f"Following a saved {attempts[index]['phase']} worker and returning to the phase rows", flush=True)
            follow_worker(browser, attempts, expected, index)
            browser.owner(self)
            history_count(browser, expected, hidden)
        assert observation_state(self, attempts, browser.deadline) == before
        if stage == "decision":
            return count  # Keep the composer in the same session through submission.
        if stage == "repair":
            self.repair_target = expected[indices[0]]
        else:
            browser.close()
        return count

    def observe_decision_form(self, interaction):
        print("Matching the neutral Answer guidance to the composer form", flush=True)
        data = interaction["payload"]["data"]
        self.browser.action(self.browser.wait('return button(preview, "Answer");'))
        return self.browser.wait("""
            const p = arguments[0];
            const ids = [p.handoff, p.run, p.attempt, p.decision];
            const guidance = preview?.textContent.includes("Answer in the parent composer") &&
                preview.textContent.includes("If no decision form is there");
            if (!guidance || !submit?.disabled || form.querySelector("input:checked")) return false;
            const fields = [p.change, p.phase, p.question, p.evidence, p.consequence, p.rationale, "Recommended", "Custom answer",
                            ...p.options.flatMap(o => [o.label, o.consequence])];
            const shown = preview.textContent + form.textContent;
            return fields.every(field => form.textContent.includes(field)) && !ids.some(id => shown.includes(id)) &&
                   !!one(form, 'input[type="radio"][value=""]:enabled');
        """, data)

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
                and run["state"] == "running" and run.get("dispatch", {}).get("startedAt") is not None)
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
            const openers = [...document.querySelectorAll("button")].filter(b =>
                b.innerText.trim() === "Open in right panel" && b.getClientRects().length && !preview?.contains(b));
            return task(attempts(section(preview, "Review"))[0]) === arguments[0] && openers.length === 1 && openers[0];
        """, TASKS["Review"]))
        browser.visit_worker(browser.wait("""
            let scope = button(document, "Stop workflow");
            while (scope && !scope.innerText.includes("Independent fixture")) scope = scope.parentElement;
            return [...(scope?.querySelectorAll('button') ?? [])]
                .find(b => b.innerText.startsWith("Independent fixture") && b.getClientRects().length);
        """), ordinary_worker)
        browser.owner(instance)
        report["milestone"] = "checking-loop-navigation"
        browser.visit_worker(browser.wait("""
            const review = section(preview, "Review");
            if (!review) return false;
            review.open = true;
            const [row] = attempts(review);
            const [link, ...more] = links(review);
            return task(row) === arguments[0] && hasRunningTimer(review, row) &&
                link?.ariaLabel === "Open worker for " + arguments[0] && !more.length && link.getClientRects().length && link;
        """, TASKS["Review"]), loop_worker)
        browser.owner(instance)
        report["milestone"] = "checking-isolated-stop"
        browser.action(browser.wait("return openLoopPanel();"))
        browser.action(browser.wait("""
            const review = section(panel, "Review");
            const [row] = attempts(review);
            return task(row) === arguments[0] && hasRunningTimer(review, row) && button(panel, "Stop worker");
        """, TASKS["Review"]))
        browser.wait("""
            return preview?.textContent.includes("Interrupted") && panel?.textContent.includes("Interrupted")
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
