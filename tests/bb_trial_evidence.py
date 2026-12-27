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
