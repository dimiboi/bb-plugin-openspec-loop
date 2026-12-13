"""Conservative attribution of stock-owned structured-result corrections.

This never uses prompt text as authority. It joins plugin-origin input to the
bound live stock call, worker ownership, repair counter and prior lifecycle.
"""

import re

from bb_live_probe import classify_interventions

CORRECTION = re.compile(
    r"^Structured result missing or invalid \([\s\S]+\)\. Call bb_workflow_result with one value matching the required schema\. Corrective turn ([12]) of 2\.$"
)


def correction_ordinal(event):
    if event.get("type") != "client/turn/requested":
        return None
    inputs = event.get("data", {}).get("input", [])
    if len(inputs) != 1 or inputs[0].get("type") != "text":
        return None
    match = CORRECTION.fullmatch(inputs[0].get("text", ""))
    return int(match.group(1)) if match else None


def _turn(event):
    return event.get("scope", {}).get("turnId") or event.get("data", {}).get(
        "scope", {}
    ).get("turnId")


def _actor(data):
    value = data.get("actor")
    return value.get("kind") if isinstance(value, dict) else None


def _stock_sender_matches_spawn(evidence, thread_id, data):
    """SDK sends can carry the install account; compare authenticated origins."""
    spawns = [
        row["data"]
        for row in evidence.get("events", {}).get(thread_id, [])
        if row.get("type") == "client/turn/requested"
        and row.get("data", {}).get("source") == "spawn"
        and row.get("data", {}).get("originPluginId") == "workflows"
        and row.get("data", {}).get("target", {}).get("kind") == "thread-start"
    ]
    return (
        len(spawns) == 1
        and data.get("originPluginId") == "workflows"
        and data.get("senderThreadId") is None
        and data.get("senderUserId") == spawns[0].get("senderUserId")
    )


def stock_correction_candidate(evidence, thread_id, event):
    data = event.get("data", {})
    calls = [
        call
        for call in evidence.get("calls", [])
        if call.get("childThreadId") == thread_id
    ]
    worker = next(
        (
            thread
            for thread in evidence.get("threadInventory", [])
            if thread.get("id") == thread_id
        ),
        {},
    )
    return bool(
        correction_ordinal(event)
        and data.get("originPluginId") == "workflows"
        and data.get("source") == "tell"
        and data.get("senderThreadId") is None
        and _stock_sender_matches_spawn(evidence, thread_id, data)
        and _actor(data) not in ("user", "human")
        and data.get("retryOfRequestId") is None
        and data.get("target", {}).get("kind") in ("new-turn", "auto")
        and len(calls) == 1
        and calls[0].get("phase") == "Verify"
        and calls[0].get("source") == "live"
        and worker.get("originPluginId") == "workflows"
        and worker.get("lifecycleOwnerThreadId") == evidence.get("parent")
    )


def stock_correction_proof(evidence, thread_id, event):
    data = event.get("data", {})
    ordinal = correction_ordinal(event)
    if ordinal is None or evidence.get("eventsComplete") is not True:
        return None
    if (
        data.get("originPluginId") != "workflows"
        or data.get("source") != "tell"
        or data.get("senderThreadId") is not None
        or not _stock_sender_matches_spawn(evidence, thread_id, data)
        or data.get("retryOfRequestId") is not None
        or _actor(data) in ("user", "human")
        or data.get("target", {}).get("kind") not in ("new-turn", "auto")
    ):
        return None
    calls = [
        call
        for call in evidence.get("calls", [])
        if call.get("childThreadId") == thread_id
    ]
    if len(calls) != 1:
        return None
    call = calls[0]
    if (
        call.get("source") != "live"
        or call.get("phase") != "Verify"
        or call.get("providerRetryAttempts") != 0
    ):
        return None
    count = call.get("repairAttempts")
    if type(count) is not int or count not in (1, 2, 3) or ordinal > count:
        return None
    at = event.get("createdAt")
    start = call.get("startedAt")
    finish = call.get("finishedAt")
    if (
        not isinstance(at, (int, float))
        or not isinstance(start, (int, float))
        or at < start
        or isinstance(finish, (int, float))
        and at > finish
    ):
        return None
    run = next(
        (run for run in evidence.get("runs", []) if run.get("id") == call.get("runId")),
        None,
    )
    worker = next(
        (
            thread
            for thread in evidence.get("threadInventory", [])
            if thread.get("id") == thread_id
        ),
        None,
    )
    owner = evidence.get("parent")
    if (
        not run
        or not worker
        or run.get("originThreadId") != owner
        or worker.get("originPluginId") != "workflows"
        or worker.get("lifecycleOwnerThreadId") != owner
        or not run.get("projectId")
        or worker.get("projectId") != run.get("projectId")
        or not run.get("environmentId")
        or worker.get("environmentId") != run.get("environmentId")
    ):
        return None
    rows = evidence.get("events", {}).get(thread_id, [])
    spawns = [
        row
        for row in rows
        if row.get("type") == "client/turn/requested"
        and row.get("data", {}).get("source") == "spawn"
        and row.get("data", {}).get("originPluginId") == "workflows"
        and row.get("data", {}).get("target", {}).get("kind") == "thread-start"
    ]
    if len(spawns) != 1:
        return None
    spawn = spawns[0]
    root = spawn.get("data", {}).get("requestId")
    root_accept = next(
        (
            row
            for row in rows
            if row.get("type") == "turn/input/accepted"
            and row.get("data", {}).get("clientRequestId") == root
        ),
        None,
    )
    ended = next(
        (
            row
            for row in rows
            if row.get("type") == "turn/completed"
            and root_accept
            and _turn(row) == _turn(root_accept)
            and row.get("data", {}).get("status") == "completed"
        ),
        None,
    )
    if not root or not root_accept or not ended:
        return None
    sequence = [row.get("seq") for row in (spawn, root_accept, ended, event)]
    if any(type(value) is not int for value in sequence) or not all(
        a < b for a, b in zip(sequence, sequence[1:])
    ):
        return None
    duplicates = [
        row
        for row in rows
        if row.get("data", {}).get("originPluginId") == "workflows"
        and row.get("data", {}).get("source") == "tell"
        and correction_ordinal(row) == ordinal
    ]
    if len(duplicates) != 1:
        return None
    request = data.get("requestId")
    if not isinstance(request, str) or not request:
        return None
    accepted = next(
        (
            row
            for row in rows
            if request
            and row.get("type") == "turn/input/accepted"
            and row.get("data", {}).get("clientRequestId") == request
        ),
        None,
    )
    if accepted:
        started = next(
            (
                row
                for row in rows
                if row.get("type") == "turn/started" and _turn(row) == _turn(accepted)
            ),
            None,
        )
        if not started or not (
            event["seq"] < accepted["seq"] and started["seq"] < accepted["seq"]
        ):
            return None
    return {
        "ordinal": ordinal,
        "stockRepairAttempts": count,
        "phase": "Verify",
        "stockWorkerBound": True,
        "pluginOrigin": "workflows",
        "priorTurnCompleted": True,
        "inputAccepted": accepted is not None,
        "lifecycle": "accepted" if accepted else "queued-stock-dispatch",
    }


def classify_trial_interventions(evidence):
    filtered = {}
    expected = []
    unattributed = 0
    pending = 0
    for index, (thread, rows) in enumerate(evidence.get("events", {}).items()):
        keep = []
        for row in rows:
            if correction_ordinal(row) is not None:
                proof = stock_correction_proof(evidence, thread, row)
                if proof:
                    expected.append(
                        {
                            "role": "parent" if index == 0 else "child-" + str(index),
                            **proof,
                        }
                    )
                    continue
                if stock_correction_candidate(evidence, thread, row):
                    pending += 1
                data = row.get("data", {})
                # initiator=user is also stock's default. Without an explicit
                # actor/sender witness, a stock-shaped but unproven input is unknown.
                if (
                    _actor(data) not in ("user", "human")
                    and (
                        data.get("senderUserId") is None
                        or _stock_sender_matches_spawn(evidence, thread, data)
                    )
                    and data.get("senderThreadId") is None
                ):
                    row = {
                        **row,
                        "data": {
                            **data,
                            "initiator": "unattributed",
                            "actor": {"kind": "unattributed"},
                        },
                    }
                    unattributed += 1
            keep.append(row)
        filtered[thread] = keep
    result = classify_interventions(filtered)
    result.update(
        expectedStockCorrectionCount=len(expected),
        expectedStockCorrections=expected,
        unattributedStockLikeInputs=unattributed,
        pendingStockCorrectionProofCount=pending,
    )
    return result


def may_resample_stock_proof(attribution, attempts, elapsed_seconds):
    pending = attribution.get("pendingStockCorrectionProofCount", 0)
    return (
        attribution.get("count") == "unknown"
        and pending > 0
        and attribution.get("unknownCount") == pending
        and attribution.get("knownInterventionCount") == 0
        and attribution.get("pendingCount") == 0
        and attempts < 3
        and elapsed_seconds < 10
    )
