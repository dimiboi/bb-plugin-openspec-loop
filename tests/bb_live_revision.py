"""Opt-in native coordinator trial for accepted Apply revision recovery.

The driver observes; the native parent alone starts and advances Loop. Controlled
fault workers are deterministic. Verify uses the exact economical native child.
Imports, assessment, and unit tests launch no paid agents.
"""
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import time

from bb_live_probe import (CHILD, PARENT, _access_problem, _before, _notice, _time,
                           _turns, _usage,
                           effective_selections, preflight)
from bb_test_instance import NODE
from bb_stock_corrections import classify_trial_interventions, may_resample_stock_proof

FIXTURE_SELECTION = {"provider": "acp-loop-fixture", "model": "fixture", "reasoningLevel": "medium"}
PHASES = ["Review", "Apply", "Revise", "Review", "Apply", "Verify", "Archive"]
# An accepted revision whose reply is lost leaves the original run and one successor that enters at Revise.
MAX_RUNS = 2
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


def prepare(instance):
    # Shared fault setup owns ACP registration and accepted-result loss. It must
    # neither create a parent nor inject a completion notice.
    from bb_scripted_revision import configure_revision_fixture
    configure_revision_fixture(instance, scope="within", delivery="lost", notices="single")
    (instance.root / "pause-first").touch()
    # Native skill discovery uses the provider's project roots, independent of
    # deterministic ACP fixture roots. Only Verify gets the native provider.
    skill = instance.checkout / ".agents/skills/openspec-verify-change/SKILL.md"
    skill.parent.mkdir(parents=True, exist_ok=True)
    skill.write_text("---\nname: openspec-verify-change\ndescription: Verify the greeting fixture independently.\n---\n"
        "Follow the stock Verify assignment. Read the exact clearance.skill.path and compute SHA256 over the bytes you read. "
        "Before candidate work, call opened with BOTH source set to that exact path AND digest set to the computed SHA256. "
        "Require accepted:true. If opened returns accepted:false with correction, supply its missing fields, reread the selected "
        "source if needed and retry opened in this same worker before any candidate work. A missing-field correction is not "
        "a verification blocker. A nonempty wrong path or digest remains a refusal. "
        "Use the supplied pinned Node executable: " + NODE + ". Run node --test greet.test.mjs, "
        "node greet.mjs Ada and node greet.mjs --json Ada. Require all tests pass, plain output Hello, Ada! "
        "and JSON {\"message\":\"Hello, Ada!\"}. Read the plan, delta and completed tracker and ensure "
        "the implementation satisfies them. These checks do not read canonical specs. "
        "Do not edit files. Record exactly seven check entries: pinned Node version; child Node version; "
        "focused test; plain greeting; JSON greeting; reviewed plan and completed tracker; read-only verification. "
        "Record commands and results in a clean Loop phase result only after success. "
        "The result response contains workflowResult, a compact receipt with its typed routing fields. "
        "The tool returns MCP text content, which the provider may render as JSON text; do not assume the raw "
        "JavaScript tool return is the parsed phase response. First inspect the actual result, for example: "
        "const toolReply = await tools.openspec_loop_phase(finalResultArguments); text(toolReply); "
        "Decode the returned JSON text to obtain workflowResult, or read the rendered workflowResult object. "
        "Then call bb_workflow_result separately with that exact issued object as value and end the turn. "
        "Preserve the complete receipt string and do not rebuild protocol metadata. "
        "Do not reconstruct, summarize or render the saved full verdict, checks or evidence as the stock result.\n")
    for phase in ("Review", "Apply", "Revise", "Verify", "Archive"):
        _rpc(instance, "savePreferences", {"projectId": instance.project_id, "phases": [phase],
             "selection": CHILD if phase == "Verify" else FIXTURE_SELECTION})
    source = subprocess.check_output([NODE, "--input-type=module", "-e",
        'import {workflowSource} from "./src/workflow.ts"; process.stdout.write(workflowSource)'], cwd=instance.package)
    return hashlib.sha256(source).hexdigest()


def assignment():
    return ("Use the installed openspec-loop skill to deliver the prepared show-greeting change "
            "through native archive. Follow it through and report the final result.\n")


def canonical_digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                    separators=(",", ":")).encode()).hexdigest()


def route_of(result, stop=None):
    return {"kind": result.get("kind"), **({"retryable": True} if result.get("retryable") is True else {}),
            **({"reroute": result["reroute"]} if result.get("reroute") else {}), **({"stop": True} if stop else {})}


def phase_receipt(context):
    """The compact receipt Loop issues: a digest of the saved acceptance plus its typed routing fields."""
    route = route_of(context["result"], context.get("stop"))
    return {"receipt": "loop-rc-v1:" + canonical_digest({**context, "route": route}), **route}


def capture_acceptances(instance, evidence):
    """Read durable full evidence without reconciling Loop or retaining raw text."""
    path = instance.root / "instance/plugins/openspec-loop/data.db"
    captured = dict(evidence.get("acceptances", {}))
    if not path.is_file():
        return captured
    by_run = {run["id"]: run for run in evidence.get("runs", [])}
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
        records = [json.loads(row[0]) for row in db.execute("SELECT body FROM workflow_handoffs")]
    for record in records:
        entries = [(phase, entry, None) for phase, entry in record.get("evidence", {}).items()]
        latest = record.get("latest", {})
        if latest:
            entries.append((latest.get("phase"), {**latest, "full": latest.get("fingerprint")}, latest.get("at")))
        for phase, entry, accepted_at in entries:
            call = next((call for call in evidence.get("calls", []) if call.get("id") == entry.get("call") and call.get("phase") == phase), None)
            run = by_run.get(call.get("runId")) if call else None
            if not call or not run or record.get("id") != run.get("args", {}).get("handoff") or entry.get("attempt") != run.get("args", {}).get("attempt"):
                continue
            context = {"version": 2, "handoff": record["id"], "attempt": entry["attempt"], "run": run["id"],
                       "call": call["id"], "worker": call.get("childThreadId"), "phase": phase,
                       "fingerprint": entry.get("full"), "result": entry.get("result"),
                       **({"stop": True} if entry.get("stop") else {})}
            previous = captured.get(call["id"], {})
            captured[call["id"]] = {"context": context, "acceptedAt": accepted_at if accepted_at is not None else previous.get("acceptedAt")}
    return captured


def receipt_audit(evidence):
    by_run = {run["id"]: run for run in evidence.get("runs", [])}
    audits = []
    for call in evidence.get("calls", []):
        run = by_run.get(call.get("runId"), {})
        # Archive forwards Loop's result unchanged and a lost reply has no result to relay.
        # A denied retry relays the unrecorded receipt, which grants nothing and has no acceptance.
        if (call.get("phase") == "Archive" or call.get("status") != "succeeded"
                or (isinstance(call.get("result"), dict) and call["result"].get("receipt") == "unrecorded")):
            continue
        saved = evidence.get("acceptances", {}).get(call.get("id"), {})
        context = saved.get("context")
        available = (isinstance(context, dict) and isinstance(context.get("result"), dict)
                     and isinstance(context.get("fingerprint"), str))
        expected = phase_receipt(context) if available else None
        actual = call.get("result")
        result = context.get("result", {}) if available else {}
        evidence_text = result.get("evidence")
        audits.append({"phase": call.get("phase"), "available": available,
            "stockReceipt": actual.get("receipt") if isinstance(actual, dict) and isinstance(actual.get("receipt"), str)
                and len(actual["receipt"]) <= 100 else None,
            "identityCorrelated": bool(available and context.get("handoff") == run.get("args", {}).get("handoff")
                and context.get("attempt") == run.get("args", {}).get("attempt") and context.get("run") == run.get("id")
                and context.get("call") == call.get("id") and context.get("worker") == call.get("childThreadId")
                and context.get("phase") == call.get("phase")),
            "stockReceiptMatchesFullAcceptance": bool(available and actual == expected),
            "acceptedKind": result.get("kind") if result.get("kind") in ("done", "clean", "findings", "blocked") else None,
            "acceptedCheckCount": len(result.get("checks", [])),
            "acceptedResultSha256": canonical_digest(result) if available else None,
            "acceptedEvidenceSha256": hashlib.sha256(evidence_text.encode()).hexdigest() if isinstance(evidence_text, str) else None,
            "expectedReceipt": expected["receipt"] if expected else None})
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
    known = "Saved phase acceptance conflicts with the completed stock run."
    if known in value:
        return known
    opened_error = "Opened skill source differs from the selected installation."
    if opened_error in value:
        return opened_error
    return "sha256:" + hashlib.sha256(value.encode()).hexdigest()


def _wire_shape(value):
    if not isinstance(value, dict):
        return {"type": type(value).__name__}
    receipt = value.get("receipt")
    shape = {"type": "object", "fields": sorted(key if key in ("receipt", "reason", "digest", "version", "kind", "retryable", "reroute", "stop")
             else "unrecognized" for key in value), "receiptType": type(receipt).__name__}
    if isinstance(receipt, str):
        if receipt == "unrecorded" or re.fullmatch(r"loop-rc-v1:[0-9a-f]{64}", receipt):
            shape["receipt"] = receipt
        else:
            shape["receiptSha256"] = hashlib.sha256(receipt.encode()).hexdigest()
    if isinstance(value.get("reason"), str):
        shape["reason"] = redact_diagnostic(value["reason"])
    return shape


def public_wire_evidence(evidence):
    """Preserve bounded public tool proof before disposable storage disappears."""
    proof = []
    for call in evidence.get("calls", []):
        if call.get("phase") != "Verify":
            continue
        rows = evidence.get("events", {}).get(call.get("childThreadId"), [])
        issued, submitted, opened, errors = [], [], [], []
        issued_value = submitted_value = None
        for event in rows:
            item = event.get("data", {}).get("item", {})
            if event.get("type") != "item/completed" or item.get("type") != "toolCall":
                continue
            tool, args = item.get("tool", ""), item.get("arguments", {})
            if "openspec_loop_phase" in tool:
                if args.get("action") == "opened":
                    attempt = {"seq": event.get("seq"), "sourceSupplied": bool(args.get("source")),
                               "digestSupplied": bool(args.get("digest")), "accepted": None, "missing": []}
                    for response in _objects(item.get("result")):
                        if type(response.get("accepted")) is bool:
                            attempt["accepted"] = response["accepted"]
                        correction = response.get("correction", {})
                        if isinstance(correction, dict) and isinstance(correction.get("missing"), list):
                            attempt["missing"] = [field for field in correction["missing"] if field in ("source", "digest")]
                    opened.append(attempt)
                for response in _objects(item.get("result")):
                    value = response.get("workflowResult")
                    if isinstance(value, dict):
                        issued_value = value
                        issued.append({"seq": event.get("seq"), "wire": _wire_shape(value)})
                if isinstance(item.get("error"), str):
                    errors.append(redact_diagnostic(item["error"]))
            if "bb_workflow_result" in tool:
                submitted_value = args.get("value")
                submitted.append({"seq": event.get("seq"), "wire": _wire_shape(args.get("value"))})
        final_messages = [redact_diagnostic(event.get("data", {}).get("item", {}).get("text", ""))
            for event in rows if event.get("type") == "item/completed" and
            event.get("data", {}).get("item", {}).get("type") == "agentMessage"]
        proof.append({"phase": "Verify", "opened": opened, "issued": issued, "submitted": submitted,
            "submittedMatchesIssued": bool(issued and submitted and issued_value == submitted_value),
            "publicToolErrors": list(dict.fromkeys(errors)), "finalWorkerMessage": final_messages[-1] if final_messages else None})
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
        for message in re.findall(r"Completed stock[^\n\r\"}]{1,250}", output):
            parent_refusals.append(redact_diagnostic(message.rstrip("\\")))
    return {"workers": proof, "parentRefusals": list(dict.fromkeys(parent_refusals))}


def _event_before(first, second):
    if not first or not second:
        return False
    a, b = first.get("seq"), second.get("seq")
    if isinstance(a, int) and isinstance(b, int):
        first_time, second_time = _time(first), _time(second)
        return a < b and (first_time <= second_time if first_time is not None and second_time is not None else True)
    return _before(_time(first), _time(second))


def handling_turn(events, run_id, strict=False):
    """Bind an authenticated completion to its accepted request's actual turn.

    A fast phase can deliver a steer inside an already active turn. That input
    must be accepted before advance, even though its containing turn began earlier.
    """
    for notice in (event for event in events if _notice(event, run_id)):
        request = notice.get("data", {}).get("requestId")
        accepted = next((event for event in events if request and event.get("type") == "turn/input/accepted"
                         and event.get("data", {}).get("clientRequestId") == request), None)
        if accepted:
            turn_id = accepted.get("scope", {}).get("turnId") or accepted.get("data", {}).get("scope", {}).get("turnId")
            start = next((event for event in _turns(events, "started")
                          if turn_id and event.get("scope", {}).get("turnId") == turn_id), None)
            if not start or not _event_before(notice, accepted) or not _event_before(start, accepted):
                continue
        elif strict or request:
            continue
        else:
            # Minimal synthetic evidence used by historical harness tests.
            start = next((event for event in _turns(events, "started") if _event_before(notice, event)), None)
            accepted = start
        if not start:
            continue
        ended = next((event for event in _turns(events, "completed")
                      if event.get("scope", {}).get("turnId") == start.get("scope", {}).get("turnId")), None)
        return {"notice": notice, "accepted": accepted, "start": start, "end": ended,
                "steered": _event_before(start, notice), "explicit": bool(request)}
    return None


def parent_wake_receipts(events, run_id):
    handling = handling_turn(events, run_id)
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
        output = item.get("aggregatedOutput") if item.get("type") == "commandExecution" else (
            item.get("result") if item.get("type") == "toolCall" else None)
        for receipt in _objects(output):
            if receipt.get("workflowId") == run_id and "disposition" in receipt:
                receipts.append(receipt)
    return receipts


def parent_archive_receipt(events, run_id):
    return next((receipt for receipt in parent_wake_receipts(events, run_id)
                 if receipt.get("disposition") == "confirmed-archive" and receipt.get("checkoutReleased") is True), None)


def terminal_settlement_blocker(evidence, threads, parent_queue_empty):
    if not parent_queue_empty or evidence.get("eventsComplete") is not True:
        return False
    runs = evidence.get("runs", [])
    if not runs or not all(r.get("status") in ("succeeded", "failed", "cancelled") for r in runs):
        return False
    latest = max(runs, key=lambda r:r.get("createdAt", 0))
    if latest.get("notificationOutcome") != "delivered" or not threads:
        return False
    for thread in threads:
        if (thread.get("status") not in ("idle", "error") or thread.get("queuedWork") != "none"
                or thread.get("hasPendingInteraction") is not False
                or any(thread.get("activity", {}).get(key, 1) != 0 for key in (
                    "activeBackgroundAgentCount", "activeBackgroundCommandCount", "activeWorkflowCount"))):
            return False
    receipts = parent_wake_receipts(evidence.get("events", {}).get(evidence.get("parent"), []), latest["id"])
    if receipts and receipts[-1].get("disposition") == "pending" and receipts[-1].get("settlement") and not receipts[-1].get("settling"):
        return True
    # A nonzero advance is also an observed refusal. Downstream artifacts cannot
    # exist on this path and must not turn its known outcome into a timeout.
    events = evidence.get("events", {}).get(evidence.get("parent"), [])
    handling = handling_turn(events, latest["id"], evidence.get("strictNoticeBindings", False))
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
        context = saved.get("context", {})
        if context.get("phase") == "Verify" and context.get("call") in call_ids:
            accepted.append({"result": context.get("result", {}), "at": saved.get("acceptedAt")})
    for event in evidence.get("events", {}).get(evidence.get("parent"), []):
        if event.get("type") != "item/completed":
            continue
        item = event.get("data", {}).get("item", {})
        output = item.get("aggregatedOutput") if item.get("type") == "commandExecution" else (
            item.get("result") if item.get("type") == "toolCall" else None)
        for value in _objects(output):
            latest = value.get("latest", {})
            if isinstance(latest, dict) and latest.get("phase") == "Verify" and latest.get("call") in call_ids:
                accepted.append(latest)
    findings = [row for row in accepted if row.get("result", {}).get("kind") == "findings" and row.get("result", {}).get("findings")]
    clean = [row for row in accepted if row.get("result", {}).get("kind") == "clean"]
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
    interventions = classify_trial_interventions(evidence)
    assertions, missing = {}, []

    def check(name, value, available=True):
        assertions[name] = bool(value) if available else None
        if not available:
            missing.append(name)

    complete = evidence.get("eventsComplete") is True
    check("completeEventHistory", complete, evidence.get("eventsComplete") is not None)
    check("noInterventions", interventions["count"] == 0, interventions["count"] != "unknown")
    check("noPendingInteractions", interventions["pendingCount"] == 0)
    check("boundedRuns", len(runs) == MAX_RUNS)
    actual_phases = [c.get("phase") for c in calls]
    retry = actual_phases == ["Review", "Apply", "Apply", *PHASES[2:]]
    retry_seen = actual_phases[:3] == ["Review", "Apply", "Apply"]
    check("phaseSequence", actual_phases == PHASES or retry)
    check("oneReviseSuccessor", sum(c.get("phase") == "Revise" for c in calls) == 1)
    check("distinctWorkers", len({c.get("childThreadId") for c in calls}) == len(calls))
    check("boundedParentTurns", 2 <= len(_turns(parent_events, "started")) <= evidence.get("parentTurnLimit", 8))
    check("noUnexpectedThreads", evidence.get("threadCount") == len(calls) + 1,
          evidence.get("threadCount") is not None)
    accepted = [e for e in fault if e.get("action") == "accepted-revision"]
    dropped = [e for e in fault if e.get("action") == "response-dropped-before-stock"]
    check("acceptedRevisionOnce", len(accepted) == 1 and accepted[0].get("reroute") == "revise")
    check("acceptedApplyResponseLost", len(dropped) == 1 and len(accepted) == 1
          and dropped[0].get("thread") == accepted[0].get("thread")
          and accepted[0].get("thread") is not None
          and ("runId" not in dropped[0] or dropped[0]["runId"] == accepted[0].get("runId"))
          and any(c.get("childThreadId") == accepted[0]["thread"] and c.get("runId") == accepted[0].get("runId")
                  and c.get("phase") == "Apply" and c.get("status") == "failed" for c in calls))
    check("acceptedApplyNotWrittenTwice", len(accepted) == 1 and sum(
        e.get("action") == "cleared" and e.get("stage") == "Apply" and e.get("runId") == accepted[0].get("runId")
        for e in fault) == 1)
    check("stockRetryDeniedWriteClearance", not retry_seen or bool(runs) and
          calls[1].get("runId") == calls[2].get("runId") == runs[0].get("id") and any(
              e.get("action") == "revision-retry-denied" and e.get("runId") == runs[0].get("id")
              for e in fault))
    check("stockObservedLostResponse", bool(runs) and any(
        c.get("runId") == runs[0].get("id") and c.get("phase") == "Apply" and c.get("status") == "failed"
        and c.get("result") is None for c in calls))
    check("exactlyTwoApplyWriteGrants", sum(e.get("action") == "cleared" and e.get("stage") == "Apply"
                                           for e in fault) == 2)
    check("nativeArchiveOnce", sum(e.get("action") == "native-invocation" for e in fault) == 1)
    revisions = [e for e in fault if e.get("action") == "plan-revised"]
    reviews = [e for e in fault if e.get("action") == "scope-reviewed"]
    check("independentWithinScopeReview", len(revisions) == 1 and any(
        fault.index(review) > fault.index(revisions[0]) and review.get("thread") != revisions[0].get("thread")
        and review.get("scope") == "within-scope" for review in reviews))
    check("noOwnerAnswer", not any(e.get("action") == "owner-decision-answered" for e in fault))
    check("fixtureOutputs", evidence.get("fixtureResult") is True, evidence.get("fixtureResult") is not None)
    final = evidence.get("final", {})
    check("confirmedArchive", final.get("disposition") == "confirmed-archive")
    check("checkoutReleased", final.get("checkoutReleased") is True)
    check("parentConfirmedBeforeObserver", bool(runs) and
          parent_archive_receipt(parent_events, runs[-1]["id"]) is not None, complete)
    check("archiveArtifactsAndCanonicalSpec", evidence.get("archiveArtifacts") is True,
          evidence.get("archiveArtifacts") is not None)
    check("selectedWorkflowSource", bool(runs) and all(r.get("sourceHash") == evidence.get("sourceHash") for r in runs))
    check("sameOwner", bool(runs) and all(r.get("originThreadId") == parent for r in runs))
    # The successor is one full attempt that enters at Revise. No run is a single-phase step.
    check("successorEntersAtRevise", len(runs) == MAX_RUNS and runs[1].get("args", {}).get("entry") == "revise"
          and not any("step" in run.get("args", {}) for run in runs))
    receipts = receipt_audit(evidence)
    check("receiptBoundToFullAcceptance", bool(receipts) and all(
        row["identityCorrelated"] and row["stockReceiptMatchesFullAcceptance"] for row in receipts),
        all(row["available"] for row in receipts) and (len(receipts) == 5 or len(runs) < MAX_RUNS))
    verify_ack = next((row for row in receipts if row["phase"] == "Verify"), {})
    wire_proof = public_wire_evidence(evidence)
    if evidence.get("requirePublicWireProof"):
        wire = next(iter(wire_proof["workers"]), {})
        available = bool(wire.get("issued") and wire.get("submitted"))
        check("nativePublicWireCaptured", available and wire.get("submittedMatchesIssued") is True, available)
    check("sevenAcceptedVerifyChecksPreserved", verify_ack.get("acceptedKind") == "clean" and
          verify_ack.get("acceptedCheckCount") == 7 and verify_ack.get("stockReceiptMatchesFullAcceptance") is True,
          bool(verify_ack) if len(runs) == MAX_RUNS else True)
    full_verify = next((saved.get("context", {}).get("result", {}) for saved in evidence.get("acceptances", {}).values()
                        if saved.get("context", {}).get("phase") == "Verify"), {})
    final_checks = final.get("outcome", {}).get("checks")
    check("finalArtifactPreservesAcceptedVerifyChecks", bool(full_verify.get("checks")) and
          final_checks == full_verify["checks"], bool(final) if len(runs) == MAX_RUNS else True)
    handoff = runs[0].get("args", {}).get("handoff") if runs else None
    revision = runs[1].get("args", {}).get("revisionId") if len(runs) > 1 else None
    check("sameHandoffAndAcceptedRevision", bool(handoff and revision) and all(
        r.get("args", {}).get("handoff") == handoff and
        (index == 0 or r.get("args", {}).get("revisionId") == revision) for index, r in enumerate(runs)))
    check("noFallback", not any(e.get("type") == "provider/modelFallback" for rows in events_by_thread.values() for e in rows))
    check("noDriverNudge", not evidence.get("driverNudges"))
    check("noProviderRetries", all(not c.get("providerRetryAttempts") for c in calls))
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
    check("oneSuccessorPerCompletedRun", len(successors) == MAX_RUNS - 1 and all(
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
    check("noParentResumeOrDirectDispatch", not any(re.search(
        r"\bbb\s+(?:openspec-loop\s+resume|workflows\s+run)\b|bb_workflow_run", cmd) for _, cmd in commands))
    chains, advances, completion_proof, handling_turns = [], [], [], set()
    for index, run in enumerate(runs):
        handling = handling_turn(parent_events, run["id"], evidence.get("strictNoticeBindings", False))
        wake, ended = (handling["start"], handling["end"]) if handling else (None, None)
        if wake:
            handling_turns.add(wake.get("scope", {}).get("turnId"))
        chain = bool(handling and ended) and run.get("notificationOutcome") == "delivered"
        if chain:
            chain = _before(run.get("finishedAt"), _time(handling["notice"]))
        if index + 1 < len(runs):
            created = runs[index + 1].get("createdAt")
            chain = chain and isinstance(created, (int, float)) and _time(handling["accepted"]) <= created < _time(ended)
        chains.append(bool(chain))
        advances.append(any(re.search(r"\bbb\s+openspec-loop\s+advance\s+[\"'\\]*" + re.escape(run["id"]) + r"\b", cmd)
                            and handling and ended and event.get("scope", {}).get("turnId") == wake.get("scope", {}).get("turnId")
                            and _event_before(handling["accepted"], event) and _event_before(event, ended)
                            for event, cmd in commands))
        completion_proof.append({"ordinal": index + 1, "inputAccepted": bool(handling and handling["explicit"]),
            "delivery": "steer" if handling and handling["steered"] else "wake" if handling else "unavailable",
            "advanceAfterAcceptance": advances[-1], "successorAfterAcceptance": bool(chain) if index + 1 < len(runs) else None})
    starts = _turns(parent_events, "started")
    first_end = next((event for event in _turns(parent_events, "completed")
                      if starts and event.get("scope", {}).get("turnId") == starts[0].get("scope", {}).get("turnId")), None)
    first_handling = handling_turn(parent_events, runs[0]["id"], evidence.get("strictNoticeBindings", False)) if runs else None
    check("initialYieldThenGenuineWake", bool(first_end and first_handling and not first_handling["steered"])
          and _before(_time(first_end), runs[0].get("finishedAt"), _time(first_handling["notice"]), _time(first_handling["start"])), complete)
    check("everyParentWakeFromCompletion", bool(starts) and all(
        event.get("scope", {}).get("turnId") in handling_turns and any(
            end.get("scope", {}).get("turnId") == starts[index - 1].get("scope", {}).get("turnId") and _event_before(end, event)
            for end in _turns(parent_events, "completed")) for index, event in enumerate(starts) if index), complete)
    check("completionDrivenSuccessors", len(chains) == MAX_RUNS and all(chains), complete)
    check("parentAdvancesEachExactCompletedRun", len(advances) == MAX_RUNS and all(advances), complete)
    selections = []
    native_threads = [parent, *[c.get("childThreadId") for c in calls if c.get("phase") == "Verify"]]
    for index, thread in enumerate(native_threads):
        expected = PARENT if index == 0 else CHILD
        values = evidence.get("effective", {}).get(thread, [])
        observed_turns = len(_turns(events_by_thread.get(thread, []), "started"))
        available = bool(values) and len(values) >= observed_turns
        check("nativeSelection-" + str(index), available and all(v == expected for v in values), available)
        selections.append({"role": "parent" if index == 0 else "Verify", "available": available,
                           "observed": [{key: value if value == expected.get(key) else "unexpected"
                                         for key, value in v.items() if key in expected} for v in values]})
    check("oneRealVerify", len(native_threads) == 2)
    check("frozenWorkerSelections", len(calls) in (len(PHASES), len(PHASES) + 1) and all(
        {"provider": c.get("resolvedProvider"), "model": c.get("resolvedModel"),
         "reasoningLevel": c.get("resolvedReasoningLevel")} ==
        (CHILD if c.get("phase") == "Verify" else FIXTURE_SELECTION) for c in calls))
    if _access_problem(events_by_thread):
        missing.append("providerAccess")
    status = ("blocked" if "providerAccess" in missing or evidence.get("terminalBlocker") else "inconclusive" if missing else
              "failed" if any(value is False for value in assertions.values()) else "passed")
    outcomes = []
    for call in calls:
        value = call.get("result")
        if isinstance(value, dict) and isinstance(value.get("receipt"), str) and value["receipt"].startswith("loop-rc-v1:"):
            value = evidence.get("acceptances", {}).get(call.get("id"), {}).get("context", {}).get("result")
        kind = value.get("kind") if isinstance(value, dict) else None
        outcomes.append({"phase": call.get("phase") if call.get("phase") in PHASES else "unexpected",
                         "status": call.get("status") if call.get("status") in
                         ("queued", "running", "succeeded", "failed", "cancelled") else "unavailable",
                         "verdict": kind if kind in ("done", "clean", "findings", "blocked", "awaiting-writer-settlement") else None})
    if status == "passed":
        cause = "completed"
    elif evidence.get("terminalBlocker"):
        cause = "loop-advance-blocked"
    elif "providerAccess" in missing:
        cause = "native-provider-access"
    elif interventions["count"] != 0:
        cause = "intervention-observed-or-unattributed"
    elif outcomes and outcomes[-1]["status"] == "failed":
        cause = "last-stock-call-failed"
    elif outcomes and outcomes[-1]["verdict"] == "blocked":
        cause = "last-worker-returned-blocked"
    elif len(runs) != MAX_RUNS:
        cause = "completion-chain-incomplete"
    elif assertions["parentConfirmedBeforeObserver"] is not True:
        cause = "parent-did-not-prove-archive-and-release"
    elif missing:
        cause = "required-evidence-unavailable"
    else:
        cause = "evidence-assertion-failed"
    return {"status": status, "assertions": assertions, "missingEvidence": missing,
            "observedCause": cause, "callOutcomes": outcomes,
            "receipts": receipts,
            "publicWireEvidence": wire_proof,
            "finalVerifyChecksSha256": canonical_digest(final_checks) if isinstance(final_checks, list) else None,
            "completionProof": completion_proof,
            "verificationTiming": verification_timing(evidence),
            "permissionMode": PERMISSION_MODE, "appliedPermissions": permission_rows,
            "interventionCount": interventions["count"], "interventions": interventions,
            "parentTurns": len(_turns(parent_events, "started")), "stockRuns": len(runs),
            "stockCallsByRun": [sum(c.get("runId") == r["id"] for c in calls) for r in runs],
            "deniedStockApplyRetries": sum(e.get("action") == "revision-retry-denied" for e in fault),
            "childDispatches": len(calls), "phaseOrder": [c.get("phase") if c.get("phase") in PHASES else "unexpected" for c in calls],
            "effectiveSelections": selections, "usage": _usage(events_by_thread)}


def run_live_revision(instance, report, timeout=300, *, delivery=None):
    report["scenario"] = "live-accepted-apply-revision"
    started = time.monotonic()
    deadline = started + min(max(float(timeout), 1), delivery.timeout_limit if delivery else 300)
    live = report.setdefault("live", {})
    live.update(selected={"parent": PARENT.copy(), "Verify": CHILD.copy(), "serviceTier": "default", "permissionMode": PERMISSION_MODE},
                roles={"parent": "native coordinator", "Review": "deterministic fixture",
                       "Apply": "deterministic response-loss fixture", "Revise": "deterministic fixture",
                       "Verify": "native independent worker", "Archive": "deterministic native helper worker"},
                controls=["initial assignment", "release first Review after parent yields"],
                authentication={}, usage={"available": False}, paidLaunches=0)
    blocked = preflight(instance, diagnostics=live["authentication"], deadline=deadline)
    if blocked:
        report["status"] = "blocked"
        live.update(status="blocked", blockedReason=blocked, parentTurns=0, childDispatches=0)
        return
    evidence = {"events": {}, "runs": [], "calls": [], "effective": {}, "fault": [], "strictNoticeBindings": True,
                "requirePublicWireProof": True,
                "eventsComplete": None, "fixtureResult": None, "final": {}}
    if delivery:
        evidence["parentTurnLimit"] = delivery.parent_turn_limit
    def assessment():
        value = assess(evidence)
        return delivery.assess(evidence, value) if delivery else value
    parent, known_threads, known_runs, context = None, set(), set(), None
    stock_proof_attempts, stock_proof_since = 0, None
    operation = "prepare"
    try:
        evidence["sourceHash"] = prepare(instance)
        if delivery:
            delivery.prepared(instance, evidence, live)
        live["permissionPreflight"] = permission_compatibility(instance)
        if not live["permissionPreflight"]["compatible"]:
            report["status"] = live["status"] = "blocked"
            live["blockedReason"] = "provider-permission-mode-unsupported"
            return
        for key, value in (("maxActiveRuns", 1), ("maxAgentCalls", 7), ("maxConcurrentAgents", 1),
                           ("totalRunTimeoutMs", int(timeout * 1000))):
            instance.bb("plugin", "config", "workflows", "set", key, str(value))
        # Settlement requires the stock handler's exact failed-request decline.
        # Keeping the handler active does not authorize or hide provider retries.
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
        context = {"BB_THREAD_ID": parent}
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
            listed = instance.bb("workflows", "list", "--limit", "20", context=context)
            evidence["runs"], evidence["calls"] = [], []
            for run in listed:
                known_runs.add(run["id"])
                rows = instance.history(run["id"], context=context)
                evidence["runs"].extend(r for r in rows if r.get("type") == "run")
                evidence["calls"].extend(r for r in rows if r.get("type") == "call")
            threads = instance.bb("thread", "list", "--project", instance.project_id,
                                  "--include-hidden", "--include-archived", "--limit", "100")
            known_threads.update(t["id"] for t in threads)
            evidence["threadCount"] = len(threads)
            evidence["threadInventory"] = threads
            evidence["events"] = {thread: instance.thread_events(thread)
                                  for thread in [parent, *sorted(known_threads - {parent})]}
            evidence["eventsComplete"] = True
            try:
                evidence["acceptances"] = capture_acceptances(instance, evidence)
            except (OSError, sqlite3.Error, ValueError) as error:
                evidence["acceptanceReadError"] = type(error).__name__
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
            terminal_runs = (len(evidence["runs"]) == MAX_RUNS and all(
                r.get("status") in ("succeeded", "failed", "cancelled") for r in evidence["runs"]))
            if terminal_runs and parent_settled:
                latest = max(evidence["runs"], key=lambda r: r.get("createdAt", 0))
                # Status can reconcile native closeout. It is permitted here only
                # after the actual parent already received confirmation and release.
                receipt = parent_archive_receipt(evidence["events"][parent], latest["id"])
                if receipt and not evidence["final"]:
                    evidence["final"] = instance.bb("openspec-loop", "status", latest["id"], context=context)
                archive = Path(evidence["final"].get("outcome", {}).get("archive", ""))
                canonical = instance.checkout / "openspec/specs/greeting/spec.md"
                evidence["archiveArtifacts"] = (
                    not (instance.checkout / "openspec/changes/show-greeting").exists()
                    and all((archive / name).is_file() for name in (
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
            excessive = (len(listed) > MAX_RUNS or len(evidence["calls"]) > len(PHASES) + 1
                         or len(threads) > len(PHASES) + 2
                         or len(_turns(evidence["events"][parent], "started")) > evidence.get("parentTurnLimit", 8))
            attribution = live["interventions"]
            if attribution.get("pendingStockCorrectionProofCount", 0):
                if stock_proof_since is None:
                    stock_proof_since = time.monotonic()
                if not excessive and may_resample_stock_proof(attribution, stock_proof_attempts,
                                                              time.monotonic() - stock_proof_since):
                    stock_proof_attempts += 1
                    live["stockCorrectionProofResamples"] = live.get("stockCorrectionProofResamples", 0) + 1
                    time.sleep(.25)
                    continue
            else:
                stock_proof_attempts, stock_proof_since = 0, None
            if excessive or live["interventionCount"] or live["interventions"]["pendingCount"]:
                live["stopReason"] = "excess-work" if excessive else "intervention-observed-or-needed"
                break
            if terminal_runs and parent_settled:
                break
            if _access_problem(evidence["events"]):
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
        for run in known_runs:
            try:
                instance.bb("workflows", "stop", run, context=context)
            except Exception:
                pass
        for thread in known_threads:
            try:
                instance.bb("thread", "stop", thread)
            except Exception:
                pass
        live["elapsedSeconds"] = round(time.monotonic() - started, 3)
