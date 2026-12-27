"""Opt-in native coordinator observations for revision and brief delivery.

The driver observes; the native parent alone starts and advances Loop. Controlled
fault workers are deterministic. Verify uses the exact economical native child.
Imports, assessment, and unit tests launch no paid agents.
"""
import hashlib
import json
from pathlib import Path
import re
from shlex import split as shell_split
import sqlite3
import subprocess
import time

from bb_live_probe import (CHILD, PARENT, _before, _event_before, _time, _turns, _usage,
                           classify_interventions, effective_selections, loop_notice_request,
                           preflight, provider_access)
from bb_test_instance import NODE

FIXTURE_SELECTION = {"provider": "acp-loop-fixture", "model": "fixture", "reasoningLevel": "medium"}
PHASES = ("Review", "Apply", "Verify", "Archive")
REVISION_PHASES = PHASES[:2]
PERMISSION_MODE = "accept-edits"
ROLE_PROVIDERS = {"parent": "codex", "Review": "acp-loop-fixture", "Apply": "acp-loop-fixture",
                  "Revise": "acp-loop-fixture", "Verify": "codex", "Archive": "acp-loop-fixture"}


def permission_compatibility(instance):
    providers = instance.bb("provider", "list", "--machine", instance.machine["id"])
    inventory = {row["id"]: row for row in providers}
    modes = {role: inventory.get(provider, {}).get("capabilities", {}).get("permissionModes", [])
             for role, provider in ROLE_PROVIDERS.items()}
    return {"mode": PERMISSION_MODE, "compatible": all(
        inventory.get(provider, {}).get("available") is True and PERMISSION_MODE in modes[role]
        for role, provider in ROLE_PROVIDERS.items()),
        "byRole": {role: [value for value in values if value in ("accept-edits", "auto", "full")]
                   for role, values in modes.items()},
        "limitation": "Mixed-provider fixture uses the narrowest common mode accept-edits; native auto is not exercised."}


def _rpc(instance, method, value):
    path = instance.root / "live-revision-rpc.json"
    path.write_text(json.dumps(value))
    return instance.bb("plugin", "rpc", "call", "openspec-loop", method,
                       "--input-file", str(path))


def prepare(instance, *, revision=True):
    # Shared fault setup owns ACP registration and accepted-result loss. It must
    # neither create a parent nor inject a completion notice.
    from bb_scripted_revision import configure_revision_fixture
    from bb_trial import configure_greeting_fixture
    if revision:
        configure_revision_fixture(instance, scope="within", delivery="lost", notices="single")
    else:
        configure_greeting_fixture(instance)
    (instance.root / "pause-first").touch()
    # Native skill discovery uses the provider's project roots, independent of
    # deterministic ACP fixture roots. Only Verify gets the native provider.
    skill = instance.checkout / ".agents/skills/openspec-verify-change/SKILL.md"
    skill.parent.mkdir(parents=True, exist_ok=True)
    skill.write_text("---\nname: openspec-verify-change\ndescription: Verify the greeting fixture independently.\n---\n"
        "Follow the Loop Verify assignment. "
        "Use the supplied pinned Node executable: " + NODE + ". Run node --test greet.test.mjs, "
        "node greet.mjs Ada and node greet.mjs --json Ada. Require all tests pass, plain output Hello, Ada! "
        "and JSON {\"message\":\"Hello, Ada!\"}. Read the plan, delta and completed tracker and ensure "
        "the implementation satisfies them. These checks do not read canonical specs. "
        "Do not edit files. Record exactly seven check entries: pinned Node version; child Node version; "
        "focused test; plain greeting; JSON greeting; reviewed plan and completed tracker; read-only verification. "
        "Record commands and results in a Loop phase outcome with destination next only after success. "
        "After Loop accepts the result, end the turn.\n")
    for phase in ("Review", "Apply", "Revise", "Verify", "Archive"):
        _rpc(instance, "savePreferences", {"projectId": instance.project_id, "phases": [phase],
             "selection": CHILD if phase == "Verify" else FIXTURE_SELECTION})


def assignment():
    return ("Use the installed openspec-loop skill to deliver the prepared show-greeting change "
            "through native archive. Follow it through and report the final result.\n")


def canonical_digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                    separators=(",", ":")).encode()).hexdigest()


def native_phase_rows(instance, owner):
    """Project the saved attempts and verified attachments for the native trial audit."""
    runs, calls = [], []
    for attempt in instance.loop_attempts(owner):
        run_id = attempt["runId"]
        worker = attempt["workerId"]
        completion = attempt.get("completion", {})
        state = attempt["state"]
        runs.append(dict(id=run_id, originThreadId=attempt["ownerThreadId"], createdAt=attempt["reservedAt"],
                         finishedAt=completion.get("at"), status=state, resumedFromRunId=attempt["predecessor"],
                         args=dict(handoff=attempt["handoffId"], attempt=attempt["attempt"],
                                   entry=attempt["phase"].lower(), answers=attempt["answers"]),
                         notificationOutcome=attempt.get("notice", {}).get("state")))
        if worker:
            selection = attempt["selection"]
            calls.append(dict(id=attempt["callId"], runId=run_id, childThreadId=worker, phase=attempt["phase"],
                              source="live", status=state, startedAt=attempt.get("dispatchedAt"),
                              finishedAt=completion.get("at"), resolvedProvider=selection["provider"],
                              resolvedModel=selection["model"], resolvedReasoningLevel=selection["reasoningLevel"],
                              attemptEvidence=attempt))
    return runs, calls


def capture_acceptances(instance, evidence):
    """Read durable outcomes passively and bind them to exact Loop execution identities."""
    from bb_scripted_revision import saved_acceptance
    records = {record["id"]: record for record in instance.loop_records(evidence["parent"])}
    by_run = {run["id"]: run for run in evidence.get("runs", [])}
    captured = {}
    for call in evidence.get("calls", []):
        run = by_run.get(call.get("runId"))
        if not run:
            continue
        record = records.get(run.get("args", {}).get("handoff"))
        if not record:
            continue
        entry = saved_acceptance(record, dict(runId=run["id"], handoffId=record["id"],
            attempt=run["args"]["attempt"], phase=call["phase"], callId=call["id"], workerId=call["childThreadId"]))
        if not entry:
            continue
        key = entry.get("acceptanceId", entry["call"])
        latest = record.get("latest", {})
        at = (latest.get("at") if latest.get("acceptanceId", latest.get("call")) == key
              else evidence.get("acceptances", {}).get(call["id"], {}).get("acceptedAt"))
        saved = record.get("evidence", {}).get(entry["phase"], {})
        current = (saved.get("acceptanceId", saved.get("call")) == key
                   and saved.get("attempt") == entry["attempt"] and saved.get("result") == entry["result"])
        decision = record.get("decision") or {}
        pending = (any(e["id"] == run["id"] and e["attempt"] == record["args"]["attempt"]
                       for e in record.get("executions", [])) and not record.get("closed")
                   and bool(decision.get("id")) and decision["id"] == entry.get("revision", {}).get("id")
                   and not decision.get("answer"))
        captured[call["id"]] = {**entry, "handoff": record["id"], "acceptedAt": at,
                                "matchesPhaseEvidence": current, "ownerDecisionPending": pending,
                                "matchesSavedChecks": current and record.get("checks") == entry["result"].get("checks")}
    return captured


def outcome_audit(evidence):
    by_run = {run["id"]: run for run in evidence.get("runs", [])}
    audits = []
    for call in evidence.get("calls", []):
        if call.get("phase") == "Archive":
            continue
        run = by_run.get(call.get("runId"), {})
        saved = evidence.get("acceptances", {}).get(call.get("id"), {})
        result = saved.get("result", {})
        reason = result.get("reason")
        destination = result.get("destination")
        audits.append({"phase": call.get("phase"), "available": bool(saved),
            "identityCorrelated": bool(saved and call.get("source") == "live"
                and saved.get("handoff") == run.get("args", {}).get("handoff")
                and saved.get("attempt") == run.get("args", {}).get("attempt") and saved.get("run") == run.get("id")
                and saved.get("call") == call.get("id") and saved.get("child") == call.get("childThreadId")
                and saved.get("phase") == call.get("phase")),
            "destination": destination if destination in ("next", "iterate", "escalate") else None,
            "acceptedCheckCount": len(result.get("checks", [])),
            "acceptedResultSha256": canonical_digest(result) if saved else None,
            "acceptedReasonSha256": hashlib.sha256(reason.encode()).hexdigest() if isinstance(reason, str) else None})
    return audits


def _objects(value, depth=0):
    """Decode only in-memory tool outputs; never retain transcripts in receipts."""
    if depth > 12:
        return
    if isinstance(value, dict):
        yield value
        for item in value.values():
            yield from _objects(item, depth + 1)
    elif isinstance(value, list):
        for item in value:
            yield from _objects(item, depth + 1)
    elif isinstance(value, str):
        decoder = json.JSONDecoder()
        # Native command tools may wrap JSON stdout in command metadata.
        for match in list(re.finditer(r"\{", value[:1_000_000]))[:1000]:
            try:
                parsed, _ = decoder.raw_decode(value[match.start():])
            except ValueError:
                continue
            yield from _objects(parsed, depth + 1)


def redact_diagnostic(value):
    # Only fixed plugin diagnostics may be copied into a portable report.
    known = "Saved phase acceptance conflicts with the completed Loop run."
    if known in value:
        return known
    opened_error = "changed since admission."
    if opened_error in value:
        return "Selected skill changed since admission."
    return "sha256:" + hashlib.sha256(value.encode()).hexdigest()


def public_outcome_evidence(evidence):
    """Summarize optional tool observations without retaining provider text."""
    proof = []
    for call in evidence.get("calls", []):
        if call.get("phase") != "Verify":
            continue
        rows = evidence.get("events", {}).get(call.get("childThreadId"), [])
        opened, submissions, errors = [], [], []
        for event in rows:
            item = event.get("data", {}).get("item", {})
            if event.get("type") != "item/completed" or item.get("type") != "toolCall":
                continue
            if "openspec_loop_phase" not in item.get("tool", ""):
                continue
            args = item.get("arguments", {})
            observed = any(response.get("accepted") is True for response in _objects(item.get("result")))
            if args.get("action") == "opened":
                opened.append(observed)
            if args.get("action") == "result":
                destination = args.get("result", {}).get("destination")
                submissions.append({"accepted": observed,
                    "destination": destination if destination in ("next", "iterate", "escalate") else None})
            if isinstance(item.get("error"), str):
                errors.append(redact_diagnostic(item["error"]))
        proof.append({"phase": "Verify", "opened": opened, "submissions": submissions,
                      "publicToolErrors": list(dict.fromkeys(errors))})
    parent_refusals = []
    for event in evidence.get("events", {}).get(evidence.get("parent"), []):
        item = event.get("data", {}).get("item", {})
        if event.get("type") != "item/completed" or item.get("type") != "commandExecution" or not item.get("exitCode"):
            continue
        if not re.search(r"\bbb\s+openspec-loop\s+advance\b", item.get("command", "")):
            continue
        output = item.get("aggregatedOutput", "")
        for value in _objects(output):
            error = value.get("error")
            message = error.get("message") if isinstance(error, dict) else error if isinstance(error, str) else None
            if message:
                parent_refusals.append(redact_diagnostic(message))
        for message in re.findall(r"Completed Loop[^\n\r\"}]{1,250}", output):
            parent_refusals.append(redact_diagnostic(message.rstrip("\\")))
    return {"workers": proof, "parentRefusals": list(dict.fromkeys(parent_refusals))}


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
            "steered": _event_before(starts[0], notice), "explicit": True}


def loop_action(command, run_id, controls):
    try:
        args = shell_split(command)
        if (len(args) == 3 and Path(args[0]).name in ("sh", "bash", "zsh")
                and args[1] in ("-c", "-lc")):
            args = shell_split(args[2])
    except ValueError:
        return False
    return (len(args) in (4, 5) and Path(args[0]).name == "bb" and args[1] == "openspec-loop"
            and args[2] in controls and args[3] == run_id and args[4:] in ([], ["--json"]))


def advances_run(command, run_id):
    return loop_action(command, run_id, ("advance",))


def completion_handling(events, runs, parent, *, controls=("advance",)):
    """Associate exact executed CLI actions with uniquely attributable BB inputs."""
    accepted = [binding for event in events if loop_notice_request(event)
                and (binding := accepted_notice(events, event))]
    by_run = {}
    for run in runs:
        if parent != run.get("originThreadId") or run.get("notificationOutcome") != "sent":
            continue
        candidates = [binding for binding in accepted if _before(run.get("finishedAt"), _time(binding["notice"]))]
        matched = {}
        for event in events:
            item = event.get("data", {}).get("item", {})
            if (event.get("type") not in ("item/started", "item/completed")
                    or item.get("type") != "commandExecution"
                    or not loop_action(item.get("command", ""), run["id"], controls)):
                continue
            inputs = [binding for binding in candidates if
                      binding["start"]["scope"]["turnId"] == event.get("scope", {}).get("turnId")
                      and _event_before(binding["accepted"], event)
                      and (not binding["end"] or _event_before(event, binding["end"]))]
            for binding in inputs:
                matched[binding["notice"]["data"]["requestId"]] = binding
        if len(matched) == 1:
            by_run[run["id"]] = next(iter(matched.values()))
    return {run: binding for run, binding in by_run.items()
            if sum(other["notice"]["data"]["requestId"] == binding["notice"]["data"]["requestId"]
                   for other in by_run.values()) == 1}


def parent_wake_receipts(events, run, parent):
    run_id = run["id"]
    handling = completion_handling(events, [run], parent).get(run_id)
    if not handling:
        return []
    wake, ended = handling["start"], handling["end"]
    receipts = []
    for event in events:
        if (event.get("type") != "item/completed" or not ended
                or event.get("scope", {}).get("turnId") != wake.get("scope", {}).get("turnId")
                or not _event_before(handling["accepted"], event) or not _event_before(event, ended)):
            continue
        item = event.get("data", {}).get("item", {})
        command = item.get("command", "") if item.get("type") == "commandExecution" else json.dumps(item.get("arguments", {}))
        if not advances_run(command, run_id) or item.get("exitCode", 0) != 0 or item.get("error"):
            continue
        output = item.get("aggregatedOutput", item.get("result"))
        for receipt in _objects(output):
            if receipt.get("runId") == run_id and "disposition" in receipt:
                receipts.append(receipt)
    return receipts


def parent_archive_receipt(events, run, parent):
    return next((receipt for receipt in parent_wake_receipts(events, run, parent)
                 if receipt.get("disposition") == "confirmed-archive" and receipt.get("checkoutReleased") is True), None)


def owner_decision_report(evidence):
    runs = evidence.get("runs", [])
    if len(runs) != len(REVISION_PHASES):
        return None
    latest = max(runs, key=lambda row: row.get("createdAt", 0))
    if latest.get("status") != "failed":
        return None
    apply = next((call for call in evidence.get("calls", []) if call.get("runId") == latest["id"]
                  and call.get("phase") == "Apply"), {})
    saved = evidence.get("acceptances", {}).get(apply.get("id"), {})
    revision = saved.get("revision", {})
    if not (saved.get("ownerDecisionPending") is True
            and revision.get("id") and revision.get("source") == "requested"
            and saved.get("requested", {}).get("planRevision") is True
            and saved.get("result", {}).get("destination") == "escalate"):
        return None
    events = evidence.get("events", {}).get(evidence.get("parent"), [])
    for report in parent_wake_receipts(events, latest, evidence.get("parent")):
        decision = report.get("decision", {})
        if (report.get("checkoutReleased") is False and decision.get("id") == revision["id"]
                and decision.get("kind") == "scope" and decision.get("planRevision") is True and not decision.get("answer")):
            return report
    return None


def terminal_settlement_blocker(evidence, threads, parent_queue_empty):
    if not parent_queue_empty or evidence.get("eventsComplete") is not True:
        return False
    runs = evidence.get("runs", [])
    if not runs or not all(r.get("status") in ("completed", "failed", "cancelled") for r in runs):
        return False
    latest = max(runs, key=lambda r:r.get("createdAt", 0))
    if latest.get("notificationOutcome") != "sent" or not threads:
        return False
    for thread in threads:
        if (thread.get("status") not in ("idle", "error") or thread.get("queuedWork") != "none"
                or thread.get("hasPendingInteraction") is not False
                or any(thread.get("activity", {}).get(key, 1) != 0 for key in (
                    "activeBackgroundAgentCount", "activeBackgroundCommandCount", "activeWorkflowCount"))):
            return False
    receipts = parent_wake_receipts(evidence.get("events", {}).get(evidence.get("parent"), []), latest,
                                    evidence.get("parent"))
    if receipts and receipts[-1].get("disposition") == "pending" and receipts[-1].get("settlement") and not receipts[-1].get("settling"):
        return True
    # A nonzero advance is also an observed refusal. Downstream artifacts cannot
    # exist on this path and must not turn its known outcome into a timeout.
    events = evidence.get("events", {}).get(evidence.get("parent"), [])
    handling = completion_handling(events, [latest], evidence.get("parent")).get(latest["id"])
    if not handling or not handling["end"]:
        return False
    wake, ended = handling["start"], handling["end"]
    for event in events:
        item = event.get("data", {}).get("item", {})
        if (event.get("type") == "item/completed" and item.get("type") == "commandExecution" and
            event.get("scope", {}).get("turnId") == wake.get("scope", {}).get("turnId") and
            _event_before(handling["accepted"], event) and _event_before(event, ended) and
            re.search(r"\bbb\s+openspec-loop\s+advance\s+[\"'\\]*" + re.escape(latest["id"]) + r"\b", item.get("command", "")) and
            isinstance(item.get("exitCode"), int) and item["exitCode"] != 0):
            return True
    return False


def intake_refused(events):
    return any(event.get("type") == "item/completed" and
               event.get("data", {}).get("item", {}).get("type") == "commandExecution" and
               re.search(r"\bbb\s+openspec-loop\s+start\b", event["data"]["item"].get("command", "")) and
               isinstance(event["data"]["item"].get("exitCode"), int) and
               event["data"]["item"]["exitCode"] != 0 for event in events)


def verification_timing(evidence):
    calls = [call for call in evidence.get("calls", []) if call.get("phase") == "Verify"]
    starts = [call["startedAt"] for call in calls if isinstance(call.get("startedAt"), (int, float))]
    start = min(starts) if starts else None
    call_ids = {call.get("id") for call in calls}
    accepted = []
    for saved in evidence.get("acceptances", {}).values():
        if saved.get("phase") == "Verify" and saved.get("call") in call_ids:
            accepted.append({"result": saved.get("result", {}), "at": saved.get("acceptedAt")})
    findings = [row for row in accepted if row.get("result", {}).get("destination") == "iterate" and row.get("result", {}).get("findings")]
    clean = [row for row in accepted if row.get("result", {}).get("destination") == "next"]
    def interval(rows, last=False):
        times = [row["at"] for row in rows if isinstance(row.get("at"), (int, float))]
        endpoint = (max(times) if last else min(times)) if times else None
        return round((endpoint - start) / 1000, 3) if start is not None and endpoint is not None and endpoint >= start else "unavailable"
    return {"firstIndependentVerify": "reached" if start is not None else "unavailable" if calls else "not-reached",
            "actionableFinding": "accepted" if findings else "absent",
            "finalCleanAcceptance": "accepted" if clean else "not-reached",
            "findingIntervalSeconds": interval(findings) if findings else "absent",
            "cleanIntervalSeconds": interval(clean, True) if clean else "not-reached"}


def assess(evidence):
    """Assess only observed, correlated evidence; reports contain no raw IDs."""
    parent = evidence.get("parent")
    events_by_thread = evidence.get("events", {})
    parent_events = events_by_thread.get(parent, [])
    runs = sorted(evidence.get("runs", []), key=lambda r: r.get("createdAt", 0))
    run_order = {run["id"]: index for index, run in enumerate(runs)}
    calls = sorted(evidence.get("calls", []), key=lambda c: (
        run_order.get(c.get("runId"), len(runs)), c.get("callIndex", c.get("startedAt", c.get("createdAt", 0)))))
    fault = evidence.get("fault", [])
    handling_by_run = completion_handling(parent_events, runs, parent)
    interventions = classify_interventions(events_by_thread, parent=parent, notice_ids=[
        binding["notice"]["data"]["requestId"] for binding in handling_by_run.values()])
    assertions, missing = {}, []

    def check(name, value, available=True):
        assertions[name] = bool(value) if available else None
        if not available:
            missing.append(name)

    revision = evidence.get("revisionProbe") is True
    expected = REVISION_PHASES if revision else PHASES
    complete = evidence.get("eventsComplete") is True
    check("completeEventHistory", complete, evidence.get("eventsComplete") is not None)
    check("noInterventions", interventions["count"] == 0, interventions["count"] != "unknown")
    check("noPendingInteractions", interventions["pendingCount"] == 0)
    check("boundedRuns", len(runs) == len(expected))
    check("phaseSequence", tuple(c.get("phase") for c in calls) == expected)
    check("oneLiveCallPerRun", len(calls) == len(runs) and all(
        run["id"] == call.get("runId") and call.get("source") == "live"
        and run.get("args", {}).get("entry") == phase.lower()
        and run.get("status") == call.get("status") == ("failed" if revision and phase == "Apply" else "completed")
        for run, call, phase in zip(runs, calls, expected)))
    check("distinctWorkers", all(c.get("childThreadId") for c in calls)
          and len({c.get("childThreadId") for c in calls}) == len(calls))
    check("boundedParentTurns", 2 <= len(_turns(parent_events, "started")) <= evidence.get("parentTurnLimit", 8))
    check("noUnexpectedThreads", evidence.get("threadCount") == len(calls) + 1,
          evidence.get("threadCount") is not None)
    check("exactWorkerTurns", evidence.get("exactWorkerTurns") is True,
          evidence.get("exactWorkerTurns") is not None)
    check("sameOwner", bool(runs) and all(r.get("originThreadId") == parent for r in runs))
    handoff = runs[0].get("args", {}).get("handoff") if runs else None
    check("sameHandoff", bool(handoff) and all(r.get("args", {}).get("handoff") == handoff for r in runs))
    audits = outcome_audit({**evidence, "calls": calls})
    destinations = ["next", "escalate"] if revision else ["next", "next", "next"]
    check("savedPhaseOutcomes", [row["destination"] for row in audits] == destinations
          and all(row["identityCorrelated"] for row in audits),
          len(audits) == len(destinations) and all(row["available"] for row in audits))
    final = evidence.get("final", {})
    final_checks = final.get("outcome", {}).get("checks")
    if revision:
        accepted = [e for e in fault if e.get("action") == "accepted-revision"]
        dropped = [e for e in fault if e.get("action") == "response-dropped-after-acceptance"]
        apply = next((call for call in calls if call.get("phase") == "Apply"), {})
        check("acceptedApplyResponseLost", len(accepted) == len(dropped) == 1
              and accepted[0].get("destination") == "escalate" and accepted[0].get("planRevision") is True
              and accepted[0].get("runId") == apply.get("runId") and bool(apply.get("childThreadId"))
              and accepted[0].get("thread") == dropped[0].get("thread") == apply["childThreadId"]
              and fault.index(accepted[0]) < fault.index(dropped[0])
              and apply.get("status") == "failed" and apply.get("result") is None)
        held = owner_decision_report(evidence)
        check("unansweredOwnerDecisionHeld", bool(held)
              and [e.get("stage") for e in fault if e.get("action") == "cleared"] == list(expected)
              and not any(e.get("action") in ("owner-decision-answered", "native-invocation") for e in fault))
    else:
        check("fixtureOutputs", evidence.get("fixtureResult") is True, evidence.get("fixtureResult") is not None)
        check("confirmedArchive", final.get("disposition") == "confirmed-archive")
        check("checkoutReleased", final.get("checkoutReleased") is True)
        check("parentConfirmedBeforeObserver", bool(runs) and
              parent_archive_receipt(parent_events, runs[-1], parent) is not None, complete)
        check("archiveArtifactsAndCanonicalSpec", evidence.get("archiveArtifacts") is True,
              evidence.get("archiveArtifacts") is not None)
        check("nativeArchiveOnce", sum(e.get("action") == "native-invocation" for e in fault) == 1)
        verify = next((saved for saved in evidence.get("acceptances", {}).values() if saved.get("phase") == "Verify"), {})
        checks = verify.get("result", {}).get("checks", [])
        check("sevenAcceptedVerifyChecksPreserved", len(checks) == 7 and verify.get("matchesSavedChecks") is True
              and final_checks == checks, bool(verify and final))
    check("noFallback", not any(e.get("type") == "provider/modelFallback" for rows in events_by_thread.values() for e in rows))
    check("noDriverNudge", not evidence.get("driverNudges"))
    check("noProviderRetries", not any(event.get("data", {}).get("retryOfRequestId") is not None
                      for rows in events_by_thread.values() for event in rows
                      if event.get("type") == "client/turn/requested"))
    permission_rows = []
    for index, (thread, rows) in enumerate(events_by_thread.items()):
        requests = [row for row in rows if row.get("type") == "client/turn/requested"]
        modes = [row.get("data", {}).get("execution", {}).get("permissionMode") for row in requests]
        available = bool(modes) and len(modes) >= len(_turns(rows, "started"))
        check("appliedPermission-" + str(index), available and all(mode == PERMISSION_MODE for mode in modes), available)
        permission_rows.append({"role": "parent" if thread == parent else "child-" + str(index),
                                "observed": [mode if mode in ("accept-edits", "auto", "full") else "unavailable" for mode in modes]})
    successors = {}
    for run in runs:
        if run.get("resumedFromRunId"):
            successors.setdefault(run["resumedFromRunId"], []).append(run["id"])
    check("oneSuccessorPerCompletedRun", len(successors) == len(expected) - 1 and all(
        successors.get(run["id"]) == [runs[index + 1]["id"]] for index, run in enumerate(runs[:-1])))
    commands = []
    for event in parent_events:
        if event.get("type") != "item/completed":
            continue
        item = event.get("data", {}).get("item", {})
        if item.get("type") == "commandExecution":
            commands.append((event, item.get("command", "")))
        elif item.get("type") == "toolCall":
            commands.append((event, json.dumps(item.get("arguments", {}))))
    check("parentUsesExternalStart", any(re.search(r"\bbb\s+openspec-loop\s+start\b", cmd)
                                           for _, cmd in commands))
    check("noParentAnswerResumeOrDirectDispatch", not any(re.search(
        r"\bbb\s+(?:openspec-loop\s+(?:answer|resume)|workflows\s+run)\b|bb_workflow_run", cmd) for _, cmd in commands))
    chains, advances, completion_proof, handling_turns = [], [], [], set()
    for index, run in enumerate(runs):
        handling = handling_by_run.get(run["id"])
        wake, ended = (handling["start"], handling["end"]) if handling else (None, None)
        if wake:
            handling_turns.add(wake.get("scope", {}).get("turnId"))
        chain = bool(handling and ended) and run.get("notificationOutcome") == "sent"
        if chain:
            chain = _before(run.get("finishedAt"), _time(handling["notice"]))
        if index + 1 < len(runs):
            created = runs[index + 1].get("createdAt")
            chain = chain and isinstance(created, (int, float)) and _time(handling["accepted"]) <= created < _time(ended)
        chains.append(bool(chain))
        advances.append(any(advances_run(cmd, run["id"])
                            and handling and ended and event.get("scope", {}).get("turnId") == wake.get("scope", {}).get("turnId")
                            and _event_before(handling["accepted"], event) and _event_before(event, ended)
                            and event.get("data", {}).get("item", {}).get("exitCode", 0) == 0
                            and not event.get("data", {}).get("item", {}).get("error")
                            for event, cmd in commands))
        completion_proof.append({"ordinal": index + 1, "inputAccepted": bool(handling and handling["explicit"]),
            "delivery": "steer" if handling and handling["steered"] else "wake" if handling else "unavailable",
            "advanceAfterAcceptance": advances[-1], "successorAfterAcceptance": bool(chain) if index + 1 < len(runs) else None})
    starts = _turns(parent_events, "started")
    first_end = next((event for event in _turns(parent_events, "completed")
                      if starts and event.get("scope", {}).get("turnId") == starts[0].get("scope", {}).get("turnId")), None)
    first_handling = handling_by_run.get(runs[0]["id"]) if runs else None
    check("initialYieldThenGenuineWake", bool(first_end and first_handling and not first_handling["steered"])
          and _before(_time(first_end), runs[0].get("finishedAt"), _time(first_handling["notice"]), _time(first_handling["start"])), complete)
    check("everyParentWakeFromCompletion", bool(starts) and all(
        event.get("scope", {}).get("turnId") in handling_turns and any(
            end.get("scope", {}).get("turnId") == starts[index - 1].get("scope", {}).get("turnId") and _event_before(end, event)
            for end in _turns(parent_events, "completed")) for index, event in enumerate(starts) if index), complete)
    check("completionDrivenSuccessors", len(chains) == len(expected) and all(chains), complete)
    check("parentAdvancesEachExactCompletedRun", len(advances) == len(expected) and all(advances), complete)
    selections = []
    native_threads = [parent, *[c.get("childThreadId") for c in calls if c.get("phase") == "Verify"]]
    for index, thread in enumerate(native_threads):
        selected = PARENT if index == 0 else CHILD
        values = evidence.get("effective", {}).get(thread, [])
        observed_turns = len(_turns(events_by_thread.get(thread, []), "started"))
        available = bool(values) and len(values) >= observed_turns
        check("nativeSelection-" + str(index), available and all(v == selected for v in values), available)
        selections.append({"role": "parent" if index == 0 else "Verify", "available": available,
                           "observed": [{key: value if value == selected.get(key) else "unselected"
                                         for key, value in v.items() if key in selected} for v in values]})
    check("expectedNativeVerifyCount", len(native_threads) == (1 if revision else 2))
    check("frozenWorkerSelections", len(calls) == len(expected) and all(
        {"provider": c.get("resolvedProvider"), "model": c.get("resolvedModel"),
         "reasoningLevel": c.get("resolvedReasoningLevel")} ==
        (CHILD if c.get("phase") == "Verify" else FIXTURE_SELECTION) for c in calls))
    access = provider_access(events_by_thread, parent, {call.get("childThreadId"):
        call.get("attemptEvidence", {}).get("completion", {}) for call in calls})
    if access:
        missing.append("providerAccess")
    elif access is None:
        missing.append("providerAccessAttribution")
    status = ("blocked" if "providerAccess" in missing or evidence.get("terminalBlocker") else "inconclusive" if missing else
              "failed" if any(value is False for value in assertions.values()) else "blocked" if revision else "passed")
    outcomes = [{"phase": call.get("phase") if call.get("phase") in PHASES else "unexpected",
                 "status": call.get("status") if call.get("status") in
                 ("queued", "running", "completed", "failed", "cancelled") else "unavailable"} for call in calls]
    if status == "passed":
        cause = "completed"
    elif evidence.get("terminalBlocker"):
        cause = "loop-advance-blocked"
    elif "providerAccess" in missing:
        cause = "native-provider-access"
    elif interventions["count"] != 0:
        cause = "intervention-observed-or-unattributed"
    elif status == "blocked" and revision:
        cause = "owner-decision-required"
    elif len(runs) != len(expected):
        cause = "completion-chain-incomplete"
    elif missing:
        cause = "required-evidence-unavailable"
    else:
        cause = "evidence-assertion-failed"
    return {"status": status, "assertions": assertions, "missingEvidence": missing,
            "observedCause": cause, "callOutcomes": outcomes,
            "savedOutcomes": audits,
            "publicOutcomeEvidence": public_outcome_evidence(evidence),
            "finalVerifyChecksSha256": canonical_digest(final_checks) if isinstance(final_checks, list) else None,
            "completionProof": completion_proof,
            "verificationTiming": verification_timing(evidence),
            "permissionMode": PERMISSION_MODE, "appliedPermissions": permission_rows,
            "interventionCount": interventions["count"], "interventions": interventions,
            "parentTurns": len(_turns(parent_events, "started")), "executionCount": len(runs),
            "workerCallsByRun": [sum(c.get("runId") == r["id"] for c in calls) for r in runs],
            "deniedApplyRetries": sum(e.get("action") == "revision-retry-denied" for e in fault),
            "childDispatches": len(calls), "phaseOrder": [c.get("phase") if c.get("phase") in PHASES else "unexpected" for c in calls],
            "effectiveSelections": selections, "usage": _usage(events_by_thread)}


def run_live_revision(instance, report, timeout=300, *, delivery=None):
    report["scenario"] = "live-accepted-apply-revision"
    started = time.monotonic()
    deadline = started + min(max(float(timeout), 1), delivery.timeout_limit if delivery else 300)
    live = report.setdefault("live", {})
    live.update(selected={"parent": PARENT.copy(), "Verify": CHILD.copy(), "serviceTier": "default", "permissionMode": PERMISSION_MODE},
                roles={"parent": "native coordinator", "Review": "deterministic fixture",
                       "Apply": "deterministic greeting fixture" if delivery else "deterministic response-loss fixture",
                       "Verify": "native independent worker", "Archive": "deterministic native helper worker"},
                controls=["initial assignment", "release first Review after parent yields"],
                authentication={}, usage={"available": False}, paidLaunches=0)
    blocked = preflight(instance, diagnostics=live["authentication"], deadline=deadline)
    if blocked:
        report["status"] = "blocked"
        live.update(status="blocked", blockedReason=blocked, parentTurns=0, childDispatches=0)
        return
    evidence = {"events": {}, "runs": [], "calls": [], "effective": {}, "fault": [],
                "revisionProbe": delivery is None,
                "eventsComplete": None, "fixtureResult": None, "final": {}}
    if delivery:
        evidence["parentTurnLimit"] = delivery.parent_turn_limit
    def assessment():
        value = assess(evidence)
        return delivery.assess(evidence, value) if delivery else value
    parent, known_threads = None, set()
    operation = "prepare"
    try:
        prepare(instance, revision=delivery is None)
        if delivery:
            delivery.prepared(instance, evidence, live)
        live["permissionPreflight"] = permission_compatibility(instance)
        if not live["permissionPreflight"]["compatible"]:
            report["status"] = live["status"] = "blocked"
            live["blockedReason"] = "provider-permission-mode-unsupported"
            return
        # Require a retry decision for the exact failed request without authorizing any retry.
        instance.bb("plugin", "enable", "provider-retry")
        plugins = instance.bb("plugin", "list")
        if isinstance(plugins, dict):
            plugins = plugins.get("plugins", [])
        retry_plugin = next((plugin for plugin in plugins if plugin.get("id") == "provider-retry"), {})
        live["retrySettlementPlugin"] = {key: retry_plugin.get(key) for key in ("enabled", "status", "version")}
        if retry_plugin.get("enabled") is not True or retry_plugin.get("status") != "running":
            report["status"] = live["status"] = "blocked"
            live["blockedReason"] = "retry-settlement-handler-unavailable"
            return
        prompt = instance.root / "live-revision-assignment.txt"
        prompt.write_text(delivery.assignment() if delivery else assignment())
        operation = "prepare-native-parent"
        prepared = instance.bb("environment", "create", "--project", instance.project_id,
            "--machine", instance.machine["id"], "--provider", "project-checkout",
            "--inputs", json.dumps({"path": str(instance.checkout)}))
        spawned = instance.bb("thread", "spawn", "--project", instance.project_id,
            "--environment", prepared.get("environment", prepared)["id"],
            "--provider", PARENT["provider"], "--model", PARENT["model"],
            "--reasoning-level", PARENT["reasoningLevel"], "--service-tier", "default",
            "--permission-mode", PERMISSION_MODE, "--prompt-file", str(prompt), "--send-at", "1h")
        parent = spawned.get("thread", spawned)["id"]
        evidence["parent"] = parent
        known_threads.add(parent)
        queued = instance.bb("thread", "queue", "list", parent)
        if isinstance(queued, dict):
            queued = queued.get("messages", queued.get("items", []))
        if len(queued) != 1:
            raise RuntimeError("initial-assignment-unavailable")
        operation = "send-one-initial-assignment"
        live["paidLaunches"] = 1
        instance.bb("thread", "queue", "send", parent, queued[0]["id"])
        while time.monotonic() < deadline:
            operation = "passive-observation"
            evidence["runs"], evidence["calls"] = native_phase_rows(instance, parent)
            threads = instance.bb("thread", "list", "--project", instance.project_id,
                                  "--include-hidden", "--include-archived", "--limit", "100")
            known_threads.update(t["id"] for t in threads)
            evidence["threadCount"] = len(threads)
            evidence["threadInventory"] = threads
            evidence["events"] = {thread: instance.thread_events(thread)
                                  for thread in [parent, *sorted(known_threads - {parent})]}
            evidence["eventsComplete"] = True
            if evidence["runs"] and len(evidence["runs"]) == len(evidence["calls"]) and all(
                    c.get("attemptEvidence") is not None and c["status"] in ("completed", "failed") for c in evidence["calls"]):
                from bb_trial_evidence import phase_observation
                try:
                    for call in evidence["calls"]:
                        rows = evidence["events"].get(call["childThreadId"], [])
                        phase_observation(instance, call["attemptEvidence"], events=rows)
                except AssertionError:
                    evidence["exactWorkerTurns"] = False
                else:
                    evidence["exactWorkerTurns"] = True

            try:
                evidence["acceptances"] = capture_acceptances(instance, evidence)
                live.pop("acceptanceReadError", None)
            except (OSError, sqlite3.Error, ValueError) as error:
                evidence["acceptances"] = {}
                live["acceptanceReadError"] = type(error).__name__
            for thread in [parent, *[c.get("childThreadId") for c in evidence["calls"] if c.get("phase") == "Verify"]]:
                evidence["effective"][thread] = effective_selections(instance, thread, evidence["events"].get(thread, []))
            barrier = instance.root / "pause-first"
            if delivery:
                delivery.observe(instance, evidence)
            if barrier.exists() and _turns(evidence["events"][parent], "completed") and (
                    not delivery or delivery.ready_to_release(evidence)):
                barrier.unlink()
            from bb_trial import canonical_greeting_contract, fixture_events, greeting_outputs
            evidence["fault"] = fixture_events(instance.root)
            parent_info = next((thread for thread in threads if thread.get("id") == parent), {})
            starts = _turns(evidence["events"][parent], "started")
            ends = _turns(evidence["events"][parent], "completed")
            parent_settled = (bool(starts) and parent_info.get("status") == "idle" and
                parent_info.get("queuedWork") == "none" and parent_info.get("hasPendingInteraction") is False and
                any(end.get("scope", {}).get("turnId") == starts[-1].get("scope", {}).get("turnId") for end in ends))
            if parent_settled:
                queue = instance.bb("thread", "queue", "list", parent)
                if isinstance(queue, dict):
                    queue = queue.get("messages", queue.get("items", []))
                parent_settled = not queue
            if delivery and delivery.finished_without_workflow(instance, evidence, parent_settled):
                live.update(assessment())
                live["stopReason"] = "direct-implementation-without-loop"
                break
            if not delivery and parent_settled and owner_decision_report(evidence):
                live["stopReason"] = "owner-decision-required"
                break
            terminal_runs = (delivery is not None and len(evidence["runs"]) == len(PHASES) and all(
                r.get("status") in ("completed", "failed", "cancelled") for r in evidence["runs"]))
            if terminal_runs and parent_settled:
                latest = max(evidence["runs"], key=lambda r: r.get("createdAt", 0))
                # The completed advance provides closeout evidence without a driver status call.
                receipt = parent_archive_receipt(evidence["events"][parent], latest, parent)
                if receipt:
                    evidence["final"] = receipt
                destination = evidence["final"].get("outcome", {}).get("archive")
                canonical = instance.checkout / "openspec/specs/greeting/spec.md"
                evidence["archiveArtifacts"] = (
                    isinstance(destination, str) and bool(destination)
                    and not (instance.checkout / "openspec/changes/show-greeting").exists()
                    and all((Path(destination) / name).is_file() for name in (
                        ".openspec.yaml", "proposal.md", "design.md", "tasks.md", "specs/greeting/spec.md"))
                    and canonical.is_file()
                    and canonical_greeting_contract(canonical.read_text()))
                try:
                    greeting_outputs(instance.checkout)
                    evidence["fixtureResult"] = True
                except (AssertionError, ValueError, subprocess.CalledProcessError):
                    evidence["fixtureResult"] = False
            live.update(assessment())
            if not evidence["runs"] and parent_settled and intake_refused(evidence["events"][parent]):
                live["stopReason"] = "intake-refused"
                break
            if parent_settled and evidence["runs"] and terminal_settlement_blocker(evidence, threads, True):
                queue = instance.bb("thread", "queue", "list", parent)
                if isinstance(queue, dict):
                    queue = queue.get("messages", queue.get("items", []))
                if terminal_settlement_blocker(evidence, threads, not queue):
                    evidence["terminalBlocker"] = True
                    live["stopReason"] = "terminal-advance-blocker"
                    break
            phase_limit = len(PHASES if delivery else REVISION_PHASES)
            excessive = (len(evidence["runs"]) > phase_limit or len(evidence["calls"]) > phase_limit
                         or len(threads) > phase_limit + 1
                         or len(_turns(evidence["events"][parent], "started")) > evidence.get("parentTurnLimit", 8))
            if (excessive or live["interventions"]["knownInterventionCount"]
                    or live["interventions"]["pendingCount"]):
                live["stopReason"] = "excess-work" if excessive else "intervention-observed-or-needed"
                break
            if terminal_runs and parent_settled:
                break
            if "providerAccess" in live["missingEvidence"]:
                live["stopReason"] = "provider-access"
                break
            time.sleep(.25)
        else:
            live["stopReason"] = "timeout"
        live.update(assessment())
        report["status"] = live["status"]
        if live.get("stopReason") == "intake-refused":
            report["status"] = live["status"] = "blocked"
        if live.get("stopReason") and report["status"] == "passed":
            report["status"] = live["status"] = "failed"
    except Exception as error:
        live.update(status="inconclusive", exceptionType=type(error).__name__, lastOperation=operation)
        live.update({key: value for key, value in assessment().items() if key != "status"})
        report["status"] = "inconclusive"
    finally:
        if delivery:
            try:
                live["terminalEvidence"] = delivery.terminal(instance, evidence)
            except Exception as error:
                live["terminalEvidence"] = {"available": False, "errorType": type(error).__name__}
        # Control actions begin only once measurement has ended. They are teardown,
        # never a substitute for parent continuation or recovery.
        for thread in known_threads:
            try:
                instance.bb("thread", "stop", thread)
            except Exception:
                pass
        live["elapsedSeconds"] = round(time.monotonic() - started, 3)
