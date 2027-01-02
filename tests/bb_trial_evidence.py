"""Independent BB request and turn witnesses for saved Loop executions."""
import hashlib


def turn_id(event):
    return (event.get("scope") or {}).get("turnId")


def phase_observation(instance, attempt, *, events=None):
    """Check the exact spawn input and one accepted worker turn, retaining raw data in memory."""
    worker = attempt["workerId"]
    if events is None:
        events = instance.thread_events(worker)
    requests = [event for event in events if event["type"] == "client/turn/requested"]
    if len(requests) != 1:
        raise AssertionError("Expected one request and zero corrective turns")
    request = requests[0]
    data = request["data"]
    inputs = data["input"]
    if len(inputs) != 1 or inputs[0].get("type") != "text":
        raise AssertionError("Expected one phase assignment input")
    prompt = inputs[0]["text"]
    completion = attempt["completion"]
    request_id, turn = completion["requestId"], completion["turnId"]
    accepted = [event for event in events if event["type"] == "turn/input/accepted"]
    started = [event for event in events if event["type"] == "turn/started"]
    completed = [event for event in events if event["type"] == "turn/completed"]
    selection = attempt["selection"]
    if not (data["source"] == "spawn" and data.get("originPluginId") == "openspec-loop"
            and data["requestId"] == request_id
            and hashlib.sha256(prompt.encode()).hexdigest() == attempt["promptDigest"]
            and all(data["execution"].get(field) == selection[field] for field in ("model", "reasoningLevel"))
            and len(accepted) == len(started) == len(completed) == 1
            and accepted[0]["data"]["clientRequestId"] == request_id
            and turn and all(turn_id(event) == turn for event in [*accepted, *started, *completed])
            and request["seq"] < started[0]["seq"] < accepted[0]["seq"] < completed[0]["seq"]
            and completed[0]["data"]["status"] == completion["kind"]):
        raise AssertionError("Loop execution and BB phase turn disagree")
    return prompt, completed[0]


def failed_turn_proof(attempt, events, end, expected_cause):
    """Keep only booleans for exact terminal error and same-turn provider cause."""
    completion = attempt["completion"]
    provider_errors = [event for event in events if event["type"] == "provider/error"
                       and turn_id(event) == completion["turnId"] and event["seq"] < end["seq"]]
    terminal = end["data"].get("error") or {}
    provider, = [event["data"] for event in provider_errors] if len(provider_errors) == 1 else [{}]
    raw_cause = provider.get("detail") or provider.get("message")
    info = provider.get("errorInfo") or {}
    http = info.get("httpStatusCode")
    details = list(dict.fromkeys(f for f in (info.get("category"), f"HTTP {http}" if http is not None else None,
                                            info.get("providerCode")) if f is not None))
    observed_cause = raw_cause + (" (" + ", ".join(details) + ")" if details else "") if raw_cause else None
    return {
        "failedTurn": completion["kind"] == "failed",
        "terminalErrorMatches": completion.get("error") == (terminal.get("message") or "BB worker turn failed."),
        "providerCauseMatches": bool(raw_cause and expected_cause in raw_cause)
            and completion.get("providerCause") == observed_cause,
    }


VERIFY_COMMANDS = {"greet.mjs --json Ada": "json", "greet.mjs Ada": "plain", "greet.mjs --welcome Ada": "welcome",
                   "greet.mjs": "missing-name", "--test greet.test.mjs": "tests"}


def safe_verify_timing(timing):
    """Keep the CLI projection independent of extra report fields and raw commands."""
    if not isinstance(timing, dict):
        return "unavailable"

    def number(value, missing="unavailable"):
        if value == missing:
            return missing
        return value if type(value) is int and value >= 0 else "unavailable"

    rows = timing.get("commands")
    commands = [dict(verify=number(row.get("verify")), exitCode=number(row.get("exitCode")),
                     elapsedMs=number(row.get("elapsedMs")),
                     command=row["command"] if row.get("command") in VERIFY_COMMANDS.values() else "unavailable")
                for row in rows if isinstance(row, dict)] if isinstance(rows, list) else "unavailable"
    return dict(firstFindingMs=number(timing.get("firstFindingMs"), "absent"),
                cleanAcceptanceMs=number(timing.get("cleanAcceptanceMs"), "not-reached"),
                commands=commands, commandOverlapMs=number(timing.get("commandOverlapMs")))


def verification_timing(attempts, acceptances, events):
    """Both milestones use the first independent Verify turn, never a sum of command times."""
    runs = [a for a in attempts if a["phase"] == "Verify"]
    start = runs[0].get("dispatch", {}).get("startedAt") if runs else None
    checked = [a for a in acceptances if a and a["phase"] == "Verify"]
    finding = next((a for a in checked if a["result"].get("findings")), None)
    clean = next((a for a in reversed(checked) if a["result"]["destination"] == "next" and not a.get("blocker")), None)

    def interval(end, missing):
        if not end:
            return missing if len(checked) == len(runs) else "unavailable"
        if type(start) is int and type(end.get("at")) is int and end["at"] >= start:
            return end["at"] - start
        return "unavailable"

    durations, overlap, latest = [], 0, 0
    indices = {run["runId"]: index for index, run in enumerate(runs, 1)}
    records = [e for e in events if e["action"] == "verify-command" and e["runId"] in indices]
    for event in sorted(records, key=lambda e: e["start"] if type(e.get("start")) is int else 0):
        begin, end = event.get("start"), event.get("end")
        row = dict(verify=indices[event["runId"]], command=VERIFY_COMMANDS.get(event.get("command"), "unavailable"),
                   exitCode=event["status"] if type(event.get("status")) is int else "unavailable")
        if type(begin) is not int or type(end) is not int or end < begin:
            overlap = None
            durations.append(dict(row, elapsedMs="unavailable"))
            continue
        if overlap is not None:
            overlap += max(0, min(latest, end) - begin)
        latest = max(latest, end)
        durations.append(dict(row, elapsedMs=end - begin))
    return dict(firstFindingMs=interval(finding, "absent"), cleanAcceptanceMs=interval(clean, "not-reached"),
                commands=durations, commandOverlapMs=overlap if durations and overlap is not None else "unavailable")


def observed_widget(instance, stage, attempts):
    """A CLI-only trial cannot attest to a rendered preview."""
    observe = getattr(instance, "observe_widget", None)
    if observe is None:
        return "unavailable"
    count = observe(stage, attempts)
    assert type(count) is int and count == 1
    return count


def interaction_counts(attribution, complete, owner_inputs=0, injected=0):
    """The driver and known BB notices were removed before classifying interventions."""
    if not complete:
        return {}
    totals = dict(scriptedOwnerInputs=owner_inputs, injectedNoticeInputs=injected)
    if type(attribution.get("count")) is int:
        totals.update(humanInputs=sum(item["kind"] == "additional-input" and item["actor"] == "human"
                                      for item in attribution["items"]),
            nativeInteractions=attribution["automatedCount"] + sum(
                item["kind"] == "interaction-resolution" for item in attribution["items"]))
    return totals


def decision_delivery(events, reference):
    """Match the exact returned receipt to a BB input, independently of phase notices."""
    import json
    from bb_live_probe import accepted_notice, decision_result, starting_notice

    def matches(data):
        if not (decision_result(data) and data.get("initiator") == "system" and data.get("source") == "tell"
                and data.get("retryOfRequestId") is None and data.get("retryAttempt") is None):
            return False
        parts = data.get("input") or []
        if len(parts) != 1 or parts[0].get("type") != "text":
            return False
        # The pinned BB release separates its heading and the tool's JSON with a blank line.
        try:
            return json.loads(parts[0]["text"].partition("\n\n")[2]) == reference
        except (KeyError, AttributeError, ValueError):
            return False

    candidates = [e for e in events if e["type"] == "client/turn/requested" and matches(e["data"])]
    if len(candidates) != 1:
        return "unknown"
    request, = candidates
    match = accepted_notice(events, request)
    if not match or any(e["type"] == "client/turn/rejected" and
                        e["data"].get("requestId") == request["data"]["requestId"] for e in events):
        return "unknown"
    if match["steered"] and (request["data"].get("target") or {}).get("kind") == "auto":
        return "active"
    return "idle" if starting_notice(events, match) else "unknown"


def delegated_edge(prior, child, saved, *, admitted, workers_verified):
    """Match one intentional omission after verifying both workers against actual BB turns."""
    allowed = {("Review", "next"): "Apply", ("Review", "iterate"): "Revise",
               ("Revise", "next"): "Review", ("Apply", "next"): "Verify",
               ("Verify", "iterate"): "Apply", ("Verify", "next"): "Archive"}
    if not (admitted is True and workers_verified is True and prior and child and saved):
        return False
    completion, notice = prior.get("completion", {}), prior.get("notice", {})
    times = (completion.get("at"), child.get("reservedAt"), child.get("dispatchedAt"), notice.get("at"))
    return (notice.get("state") == "delegated" and "messageSequence" not in notice
            and completion.get("kind") == "completed" and not prior.get("cancellation")
            and not prior.get("latePermission") and not prior.get("workerDeleted")
            and prior.get("dispatchObservation", {}).get("kind") == "observed"
            and all(completion.get(key) and prior.get("dispatch", {}).get(key) == completion[key]
                    for key in ("turnId", "requestId"))
            and all(type(value) is int for value in times) and list(times) == sorted(times)
            and child.get("trigger") == "delegated" and child.get("predecessor") == prior.get("runId")
            and all(prior.get(k) and prior[k] == child.get(k) for k in ("ownerThreadId", "handoffId"))
            and all(prior.get(k) and child.get(k) and prior[k] != child[k]
                    for k in ("attempt", "runId", "callId", "workerId"))
            and prior.get("continuePhases") is True and child.get("continuePhases") is True
            and not saved.get("superseded") and not saved.get("stop")
            and (not saved.get("blocker") or saved["blocker"]["kind"] == "native-review"
                 and child.get("phase") == "Revise")
            and all(prior.get(field) == saved.get(key) for field, key in (
                ("runId", "run"), ("callId", "call"), ("workerId", "child"),
                ("attempt", "attempt"), ("phase", "phase")))
            and child.get("phase") and allowed.get((prior.get("phase"),
                saved.get("result", {}).get("destination"))) == child["phase"])
