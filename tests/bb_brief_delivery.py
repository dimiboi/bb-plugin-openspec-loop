"""Packaged brief preparation controls and one opt-in native delivery experiment.

The scripted control authors its plan openly. The native driver never writes a
plan, dispatches Loop, or tells the parent how to invoke the plugin.
"""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess

from bb_test_instance import NODE, inventory, until
from bb_trial import (FIXTURE, configure_greeting_fixture, fingerprint, fixture_events,
                      require, run_scripted)

BRIEF = (
    "Agreed OpenSpec Explore brief: show-greeting. Add structured JSON output to the working greeting CLI. "
    "Acceptance: node greet.mjs Ada must still print Hello, Ada! followed by a newline. "
    "node greet.mjs --json Ada must print valid JSON with exactly one field, message, "
    "whose value is Hello, Ada!. Keep the existing plain greeting requirement. "
    "Use the existing formatter, add no dependencies, and test both output modes. "
    "Deliver this."
)
PLAN_FILES = (".openspec.yaml", "proposal.md", "design.md", "tasks.md", "specs/greeting/spec.md")
GUIDANCE_MARKER = "For explicit delivery of an agreed OpenSpec Explore brief"


def run_guidance_control(instance, report, timeout=180):
    """Observe installed configuration transport; this proves no native actions."""
    report["scenario"] = "unpaid-parent-guidance-transport"
    summary = report["guidance"] = {"paidModelCalls": 0, "assertions": {},
        "briefSha256": hashlib.sha256(BRIEF.encode()).hexdigest(),
        "limitation": "Deterministic ACP observes fresh-session instruction transport; native compliance is not exercised."}
    def check(name, value):
        summary["assertions"][name] = bool(value)
        require(report, name, value)
    configure_greeting_fixture(instance)
    (instance.root / "brief-guidance-control.json").write_text(json.dumps({"brief": BRIEF, "marker": GUIDANCE_MARKER}))
    baseline = fingerprint(instance.checkout)
    parent = instance.bb("thread", "spawn", "--project", instance.project_id,
        "--environment", str(instance.checkout), "--machine", instance.machine["id"],
        "--provider", "acp-loop-fixture", "--model", "fixture", "--prompt", BRIEF)
    parent = parent.get("thread", parent)["id"]
    context = {"BB_THREAD_ID": parent}
    try:
        observed = until(lambda: next((row for row in fixture_events(instance.root)
            if row.get("action") == "guidance-observed" and row.get("role") == "parent"), None), timeout)
        check("ordinaryParentReceivesConfiguredGuidance", observed.get("instructionsPresent") is True)
        requests = [row for row in instance.thread_events(parent) if row.get("type") == "client/turn/requested"]
        texts = [part.get("text") for row in requests for part in row.get("data", {}).get("input", []) if part.get("type") == "text"]
        check("naturalAssignmentUnchanged", texts == [BRIEF] and observed.get("receivedNaturalBrief") is True)
        check("transportProbeCreatesNoPlan", not (instance.checkout / "openspec/changes").exists())
        check("parentTransportWritesNoProjectFiles", fingerprint(instance.checkout) == baseline)
        # A real Review requires an agreed plan. Seed it only after observing the clean parent.
        shutil.copytree(FIXTURE / "openspec/changes", instance.checkout / "openspec/changes")
        baseline = fingerprint(instance.checkout)
        (instance.root / "owner").write_text(parent)
        launched = instance.bb("openspec-loop", "start", "show-greeting", context=context)
        run = launched["runId"]
        child = until(lambda: next((row for row in fixture_events(instance.root)
            if row.get("action") == "guidance-observed" and row.get("runId") == run
            and row.get("role") == "phase-worker"), None), timeout)
        check("phaseWorkerOmitsParentGuidance", child.get("instructionsPresent") is False)
        from bb_live_probe import _notice
        until(lambda: any(_notice(row, run) for row in instance.thread_events(parent)), timeout)
        attempts = instance.loop_attempts(parent, launched["handoff"])
        check("oneDeterministicReview", len(attempts) == 1 and attempts[0]["runId"] == run
              and attempts[0]["selection"]["provider"] == "acp-loop-fixture"
              and attempts[0]["state"] == "completed" and attempts[0]["workerId"] == child["thread"])
        from bb_trial_evidence import phase_observation
        phase_observation(instance, attempts[0])
        check("reviewTransportWritesNoProjectFiles", fingerprint(instance.checkout) == baseline)
        report["status"] = "passed"
    finally:
        instance.bb("thread", "stop", parent)


def plan_scope(change):
    """Semantic witnesses in the actual worker inputs, never fixed headings."""
    text = " ".join((change / name).read_text() for name in PLAN_FILES if (change / name).is_file())
    text = re.sub(r"\s+", " ", text.replace("`", "")).lower()
    return {
        "plainAcceptance": bool(re.search(r"greet(?:\.mjs)?\s+ada", text)) and "hello, ada!" in text,
        "jsonAcceptance": "--json" in text and "message" in text and bool(re.search(
            r"(?:only|sole|single|exactly one).{0,80}(?:field|key|message)|message.{0,80}(?:only|sole|single)", text)),
        "formatterReuse": bool(re.search(r"(?:reus|existing|shared).{0,70}format|format.{0,70}(?:reus|existing|shared)", text)),
        "noNewDependencies": bool(re.search(r"(?:no|without|zero).{0,40}(?:dependenc|package)|dependency.free", text)),
        "bothModesTested": bool(re.search(r"test|verif|assert", text)) and "json" in text and bool(re.search(r"plain|text", text)),
    }


def native_activation_witness(instance, evidence):
    """Read only this parent's correlated native instructions and skill reads."""
    from bb_live_revision import _event_before, _objects
    rows = evidence.get("events", {}).get(evidence.get("parent"), [])
    identities = {row.get("data", {}).get("providerThreadId") for row in rows if row.get("type") == "thread/identity"} - {None}
    result = {"correlatedNativeSession": False, "entryInstructionsPresent": False,
              "loopSkillInCatalog": False, "installedFullSkillOpened": False,
              "skillOpenedBeforePreparation": False}
    if not rows:
        return result
    if len(identities) == 1:
        native = identities.pop()
        if isinstance(native, str) and native and all(char in "0123456789abcdef-" for char in native):
            home = Path(instance.env["CODEX_HOME"])
            paths = [path for location in ("sessions", "archived_sessions")
                     for path in (home / location).glob("**/*-" + native + ".jsonl")]
            if len(paths) == 1:
                result["correlatedNativeSession"] = True
                for line in paths[0].read_text().splitlines():
                    try:
                        row = json.loads(line)
                    except ValueError:
                        continue
                    payload = row.get("payload", {})
                    if row.get("type") == "response_item" and payload.get("type") == "message" and payload.get("role") == "developer":
                        for block in payload.get("content", []):
                            text = block.get("text", "")
                            result["entryInstructionsPresent"] |= GUIDANCE_MARKER in text
                            result["loopSkillInCatalog"] |= bool(re.search(r"^- openspec-loop:", text, re.M))
    path = instance.package / "skills/openspec-loop/SKILL.md"
    full = path.read_text().strip()
    bodies = (full, full.split("---", 2)[-1].strip())
    opened, prepared = [], []
    for event in rows:
        if event.get("type") != "item/completed":
            continue
        item = event.get("data", {}).get("item", {})
        if item.get("type") not in ("commandExecution", "toolCall") or item.get("error") or item.get("exitCode", 0) != 0:
            continue
        output = item.get("aggregatedOutput", item.get("result", {}))
        texts = [output] if isinstance(output, str) else []
        for value in _objects(output):
            texts.extend(field for field in value.values() if isinstance(field, str))
            if value.get("preparation") is True and value.get("owner") == evidence.get("parent"):
                prepared.append(event)
        if any(body and body in text for text in texts for body in bodies):
            opened.append(event)
    result["installedFullSkillOpened"] = bool(opened)
    result["skillOpenedBeforePreparation"] = any(_event_before(read, receipt) for read in opened for receipt in prepared)
    return result


def seed_brief(checkout):
    """The positive begins with working code and canonical requirements only."""
    shutil.copytree(FIXTURE, checkout, dirs_exist_ok=True,
                    ignore=lambda directory, names: {"changes"} if Path(directory).name == "openspec" else set())
    # These are worker-only ACP fixtures, not parent planning instructions.
    for name in ("apply-change", "verify-change", "update-change"):
        skill = checkout / "fixture-skills" / ("openspec-" + name) / "SKILL.md"
        skill.parent.mkdir(parents=True)
        skill.write_text("---\nname: openspec-" + name + "\ndescription: Fixture skill.\n---\n"
                         "Record the evidence word fixture-" + name + ".\n")


def _parent(instance):
    reply = instance.bb("thread", "spawn", "--project", instance.project_id,
        "--environment", str(instance.checkout), "--machine", instance.machine["id"],
        "--provider", "acp-loop-fixture", "--model", "fixture", "--prompt", "Ready")
    thread = reply.get("thread", reply)["id"]
    instance.bb("thread", "wait", thread, "--status", "idle", "--timeout", "30s")
    return {"BB_THREAD_ID": thread}


def run_scripted_brief(instance, report, timeout=180):
    """Real CLI/storage checks. All artifacts here are labeled scripted controls."""
    report["scenario"] = "scripted-brief-delivery"
    summary = report["brief"] = {"mode": "scripted", "paidModelCalls": 0, "assertions": {}}
    def check(name, value):
        summary["assertions"][name] = bool(value)
        require(report, name, value)
    def denied(name, *args, context):
        try:
            instance.bb("openspec-loop", *args, context=context)
        except RuntimeError:
            check(name, True)
        else:
            check(name, False)
    checkout = instance.checkout
    change = checkout / "openspec/changes/show-greeting"
    check("noSeededPlan", not (checkout / "openspec/changes").exists())
    configure_greeting_fixture(instance)
    owner, rival = _parent(instance), _parent(instance)
    original = fingerprint(checkout)
    discovered = subprocess.check_output(["openspec", "list", "--json"], cwd=checkout,
                                        env=instance.env, text=True, timeout=30)
    check("discoveryIsReadOnly", isinstance(json.loads(discovered), dict) and fingerprint(checkout) == original)
    first = instance.bb("openspec-loop", "prepare", "show-greeting", "--brief", BRIEF, context=owner)
    check("preparationOwnsCheckout", first.get("preparation") is True and
          first.get("owner") == owner["BB_THREAD_ID"] and first.get("checkoutReleased") is False)
    check("prepareDoesNotWritePlan", not change.exists())
    # Simulate interruption after the first planning write; replay must retain it.
    change.mkdir(parents=True)
    (change / "proposal.md").write_text("Scripted interrupted planning control.\n")
    partial = inventory(change)
    replay = instance.bb("openspec-loop", "prepare", "show-greeting", "--brief", BRIEF, context=owner)
    check("interruptedPlanningReplay", replay.get("id") == first.get("id") and inventory(change) == partial)
    denied("competingPreparationDenied", "prepare", "other-change", "--brief", BRIEF, context=rival)
    denied("competingStartDenied", "start", "show-greeting", context=rival)
    denied("foreignReleaseDenied", "release", first["id"], context=rival)
    check("noExecutionDuringPlanning", instance.loop_attempts(owner["BB_THREAD_ID"]) == [])
    status = instance.bb("openspec-loop", "status", first["id"], context=owner)
    check("planningStatusPreservesFiles", status.get("preparation") is True and inventory(change) == partial)
    released = instance.bb("openspec-loop", "release", first["id"], context=owner)
    check("releasePreservesPartialPlan", released.get("checkoutReleased") is True and inventory(change) == partial)
    again = instance.bb("openspec-loop", "release", first["id"], context=owner)
    check("releaseReplay", again.get("checkoutReleased") is True)
    denied("freshPreparationRefusesExistingPlan", "prepare", "show-greeting", "--brief", BRIEF, context=owner)
    capture = instance.bb("openspec-loop", "prepare", "show-greeting", "--brief", BRIEF,
                          "--existing-plan", context=owner)
    check("explicitPartialCapturePreservesPlan", capture.get("preparation") is True and inventory(change) == partial)
    instance.bb("openspec-loop", "release", capture["id"], context=owner)
    # An unrelated active plan is a byte-for-byte preservation control.
    unrelated = change.with_name("unrelated-change")
    change.rename(unrelated)
    preserved = inventory(unrelated)
    candidate = instance.bb("openspec-loop", "prepare", "show-greeting", "--brief", BRIEF, context=owner)
    check("unrelatedPlanPreserved", inventory(unrelated) == preserved and not change.exists())
    instance.bb("openspec-loop", "release", candidate["id"], context=owner)
    # The deterministic ACP parent visibly owns preparation and fixture plan creation.
    (instance.root / "brief-control.json").write_text(json.dumps({"brief": BRIEF}))
    run_scripted(instance, report, timeout)
    check("unrelatedPlanPreservedThroughArchive", inventory(unrelated) == preserved)
    events = fixture_events(instance.root)
    check("scriptedParentPreparedBeforePlanning", [event["action"] for event in events
          if event.get("action") in ("scripted-parent-prepared", "scripted-parent-planned")] ==
          ["scripted-parent-prepared", "scripted-parent-planned"])


class NativeBriefDelivery:
    """Observe ordinary brief delivery with an independent native Verify worker."""
    parent_turn_limit = 10
    timeout_limit = 480

    @staticmethod
    def assignment():
        return BRIEF + "\n"

    def prepared(self, instance, evidence, live):
        change = instance.checkout / "openspec/changes"
        if change.exists() and any(change.iterdir()):
            raise AssertionError("Native trial must begin without an active change")
        if (instance.root / "brief-control.json").exists():
            raise AssertionError("Scripted planning controls are forbidden in native mode")
        self.baseline_code = (instance.checkout / "greet.mjs").read_bytes()
        self.baseline_test = (instance.checkout / "greet.test.mjs").read_bytes()
        self.baseline_spec = (instance.checkout / "openspec/specs/greeting/spec.md").read_bytes()
        evidence["brief"] = {"noSeededPlan": True, "briefSha256": hashlib.sha256(BRIEF.encode()).hexdigest()}
        live["controls"] = ["agreed brief with explicit delivery", "release first Review after parent yields"]
        live["roles"]["parent"] = "native planner and coordinator"

    def observe(self, instance, evidence):
        brief = evidence["brief"]
        brief["activation"] = native_activation_witness(instance, evidence)
        if brief.get("reviewSnapshot"):
            return
        fault = fixture_events(instance.root)
        first_review = next((event for event in fault if event.get("action") == "cleared"
                             and event.get("stage") == "Review"), None)
        if not first_review:
            return
        change = instance.checkout / "openspec/changes/show-greeting"
        exists = all((change / name).is_file() for name in PLAN_FILES)
        # Durable ownership is read directly; a driver status call must never
        # create the preparation or reconcile delivery on the parent's behalf.
        with closing(sqlite3.connect((instance.root / "instance/plugins/openspec-loop/data.db").as_uri() + "?mode=ro", uri=True)) as db:
            preparations = [json.loads(row[0]) for row in db.execute("SELECT body FROM workflow_preparations")]
        owned = [record for record in preparations if record.get("owner") == evidence.get("parent")
                 and record.get("request", {}).get("change") == "show-greeting"]
        reserved = owned[0].get("reservedAt") if len(owned) == 1 else None
        creation_times = [getattr((change / name).stat(), "st_birthtime", (change / name).stat().st_mtime) * 1000
                          for name in PLAN_FILES] if exists else []
        brief["reviewSnapshot"] = {
            "completePlan": exists,
            "files": inventory(change) if change.is_dir() else [],
            "implementationUnchanged": (instance.checkout / "greet.mjs").read_bytes() == self.baseline_code
                and (instance.checkout / "greet.test.mjs").read_bytes() == self.baseline_test,
            "canonicalUnchanged": (instance.checkout / "openspec/specs/greeting/spec.md").read_bytes() == self.baseline_spec,
            "beforeAnyApply": not any(event.get("action") == "cleared" and event.get("stage") == "Apply" for event in fault),
            "openTasks": exists and "- [ ]" in (change / "tasks.md").read_text(),
            "acceptanceScope": plan_scope(change),
            "durableParentPreparationBeforeArtifacts": isinstance(reserved, (int, float)) and bool(creation_times)
                and all(when >= reserved for when in creation_times),
            "preparationRecordsAcceptanceScope": len(owned) == 1 and all(
                token in owned[0].get("brief", "").lower() for token in ("json", "message", "ada"))
                and re.search(r"plain|text", owned[0].get("brief", ""), re.I) is not None,
        }

    @staticmethod
    def ready_to_release(evidence):
        return bool(evidence.get("brief", {}).get("reviewSnapshot"))

    def finished_without_workflow(self, instance, evidence, parent_settled):
        """An idle parent that already changed the product has failed entry."""
        if not parent_settled or evidence.get("runs") or evidence.get("calls"):
            return False
        checkout = instance.checkout
        before = {"greet.mjs": self.baseline_code, "greet.test.mjs": self.baseline_test,
                  "openspec/specs/greeting/spec.md": self.baseline_spec}
        changed = [name for name, value in before.items() if not (checkout / name).is_file()
                   or (checkout / name).read_bytes() != value]
        if not changed:
            return False
        with closing(sqlite3.connect((instance.root / "instance/plugins/openspec-loop/data.db").as_uri() + "?mode=ro", uri=True)) as db:
            preparations = [json.loads(row[0]) for row in db.execute("SELECT body FROM workflow_preparations")]
        owned = [record for record in preparations if record.get("owner") == evidence.get("parent")]
        if owned:
            return False
        evidence["brief"]["directImplementation"] = {
            "parentIdleWithEmptyQueueAndNoPendingInteraction": True,
            "preparations": 0, "workflows": 0, "changedProductFiles": changed,
            "actualParentArchiveReceipt": False,
        }
        return True

    @staticmethod
    def terminal(instance, evidence):
        """Retain passive redacted failure witnesses before disposable teardown."""
        checkout = instance.checkout
        change = checkout / "openspec/changes/show-greeting"
        result = {"activeArtifacts": inventory(change) if change.is_dir() else [],
                  "activePlanScope": plan_scope(change), "greetingChecks": {}}
        for label, args in (("plain", ["Ada"]), ("json", ["--json", "Ada"])):
            try:
                check = subprocess.run([NODE, "greet.mjs", *args], cwd=checkout, env=instance.env,
                                       capture_output=True, timeout=10)
                accepted = check.stdout == b"Hello, Ada!\n" if label == "plain" else (
                    json.loads(check.stdout) == {"message": "Hello, Ada!"})
                result["greetingChecks"][label] = {"passed": check.returncode == 0 and accepted,
                    "exitCode": check.returncode, "stdoutSha256": hashlib.sha256(check.stdout).hexdigest()}
            except (OSError, ValueError, subprocess.TimeoutExpired) as error:
                result["greetingChecks"][label] = {"passed": False, "errorType": type(error).__name__}
        canonical = checkout / "openspec/specs/greeting/spec.md"
        result["canonicalSha256"] = hashlib.sha256(canonical.read_bytes()).hexdigest() if canonical.is_file() else None
        return result

    @staticmethod
    def assess(evidence, base):
        from bb_live_revision import _event_before, _objects, _time, parent_archive_receipt
        brief = evidence.get("brief", {})
        snapshot = brief.get("reviewSnapshot", {})
        parent = evidence.get("parent")
        rows = evidence.get("events", {}).get(parent, [])
        receipts, writes, messages = [], [], []
        for event in rows:
            if event.get("type") != "item/completed":
                continue
            item = event.get("data", {}).get("item", {})
            if item.get("type") == "agentMessage":
                messages.append((event, item.get("text", "")))
            elif item.get("type") == "fileChange" and item.get("status") == "completed" and any(
                    re.search(r"openspec/changes/.*(?:proposal\.md|design\.md|tasks\.md|spec\.md|\.openspec\.yaml)$", value.get("path", ""))
                    for value in item.get("changes", [])):
                writes.append(event)
            elif item.get("type") in ("commandExecution", "toolCall"):
                output = item.get("aggregatedOutput", item.get("result", item.get("output", {})))
                for value in _objects(output):
                    if value.get("preparation") is True and value.get("owner") == parent and value.get("change") == "show-greeting":
                        receipts.append((event, value))
                args = str(item.get("command", "")) + json.dumps(item.get("arguments", {})) + item.get("tool", "")
                successful = item.get("exitCode", 0) == 0 and not item.get("error")
                file_write = re.search(r"apply_patch|write_text|writeFile|write_file|tee\s", args) or (
                    re.search(r"\b(?:cat|echo|printf)\b", args) and re.search(r">|<<", args))
                scaffold = re.search(r"\bopenspec\s+(?:new|create)\b|\bmkdir\b", args) and (
                    "show-greeting" in args or "openspec/changes" in args)
                if successful and ((re.search(r"proposal\.md|design\.md|tasks\.md|specs/greeting/spec\.md", args)
                                   and file_write) or scaffold):
                    writes.append(event)
        calls = evidence.get("calls", [])
        review = next((call for call in calls if call.get("phase") == "Review"), {})
        review_time = review.get("startedAt", review.get("createdAt"))
        prepared_before_write = bool(writes) and any(all(
            _event_before(receipt, write) and isinstance(_time(write), (int, float))
            and isinstance(review_time, (int, float)) and _time(write) <= review_time for write in writes)
            for receipt, _ in receipts)
        runs = sorted(evidence.get("runs", []), key=lambda row: row.get("createdAt", 0))
        receipt_times = []
        archive_report = parent_archive_receipt(rows, runs[-1]["id"], evidence.get("strictNoticeBindings", False)) if runs else None
        if archive_report:
            for event in rows:
                item = event.get("data", {}).get("item", {})
                output = item.get("aggregatedOutput", item.get("result", {}))
                if event.get("type") == "item/completed" and item.get("type") in ("commandExecution", "toolCall"):
                    if any(value == archive_report for value in _objects(output)):
                        receipt_times.append(_time(event))
        meaningful = any(isinstance(_time(event), (int, float)) and isinstance(when, (int, float))
            and _time(event) >= when and re.search(r"archiv", text, re.I)
            and re.search(r"verif|test|check|complete|deliver|success", text, re.I)
            for event, text in messages for when in receipt_times)
        checks = {
            "briefOnlyInitialFixture": brief.get("noSeededPlan") is True,
            "actualParentPreparedBeforePlanWrites": prepared_before_write,
            "durablePreparationBeforeNativeArtifacts": snapshot.get("durableParentPreparationBeforeArtifacts") is True,
            "preparedAcceptanceScope": snapshot.get("preparationRecordsAcceptanceScope") is True,
            "nativePlanCarriesAgreedAcceptanceAndConstraints": bool(snapshot.get("acceptanceScope"))
                and all(snapshot["acceptanceScope"].values()),
            "nativePlanObservedBeforeIndependentReview": snapshot.get("completePlan") is True and
                snapshot.get("beforeAnyApply") is True and snapshot.get("openTasks") is True,
            "planningPreservedImplementationAndCanonicalSpec": snapshot.get("implementationUnchanged") is True
                and snapshot.get("canonicalUnchanged") is True,
            "actualParentMeaningfulDeliveryReceipt": meaningful,
            "nativeParentReceivedEntryGuidance": brief.get("activation", {}).get("entryInstructionsPresent") is True,
            "nativeParentOpenedInstalledFullSkillBeforePreparation": brief.get("activation", {}).get("skillOpenedBeforePreparation") is True,
        }
        base["assertions"].update(checks)
        if base["status"] == "passed" and not all(checks.values()):
            base["status"] = "failed"
        base["briefDelivery"] = {"assertions": checks, "briefSha256": brief.get("briefSha256"),
                                 "reviewSnapshot": snapshot, "preparationReceipts": len(receipts),
                                 "parentPlanningWrites": len(writes), "activation": brief.get("activation", {})}
        if brief.get("directImplementation"):
            base["status"] = "failed"
            base["observedCause"] = "direct-implementation-without-loop"
            base["briefDelivery"]["directImplementation"] = brief["directImplementation"]
        return base


def run_native_brief(instance, report, timeout=300):
    from bb_live_revision import run_live_revision
    run_live_revision(instance, report, timeout, delivery=NativeBriefDelivery())
    report["scenario"] = "native-brief-to-delivery"
