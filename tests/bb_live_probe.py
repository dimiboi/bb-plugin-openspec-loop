"""Opt-in Loop parent wake-up probe. Imports and unit tests launch no agents.

Raw events and Codex session records remain in memory. Reports contain only
allowlisted assertions, counts and role aliases, never prompts or identifiers.
"""
from collections import Counter
import json
import re
from shlex import join as shell_join
from pathlib import Path
import shutil
import subprocess
import time

from bb_test_instance import NODE, time_left

FIXTURE = Path(__file__).parent / "fixtures" / "bb-live"
PARENT = {"provider": "codex", "model": "gpt-6-luna", "reasoningLevel": "medium"}
CHILD = {**PARENT, "reasoningLevel": "low"}
PHASES = ("Review", "Apply")
SKILL_WORKFLOWS = {"Revise": "update", "Apply": "apply", "Verify": "verify"}


def decision_result(data):
    subject = data.get("systemMessageSubject") or {}
    return (data.get("systemMessageKind") == "tool-result-delivered"
            and subject.get("kind") == "tool-call" and subject.get("toolName") == "openspec_loop_decision")


def classify_interventions(events_by_thread, *, parent=None, notice_ids=()):
    """Count extra inputs and approvals conservatively; aliases only in output.

    One initial assignment per thread is expected. Callers may supply the
    accepted BB request IDs of their matched notices. Approvals without
    actor evidence and pending interactions leave attribution incomplete.
    """
    items, pending, automated, approvals = [], set(), set(), set()
    known_human, known_other, unknown = 0, 0, 0
    for index, (thread, events) in enumerate(events_by_thread.items()):
        is_parent = (index == 0 if parent is None else thread == parent)
        role = "parent" if is_parent else "child-" + str(index)
        seen, initial = set(), False
        for event in events:
            data = event.get("data", {})
            if event.get("type") == "client/turn/requested":
                if decision_result(data):
                    # Delivery is a system input, separate from the underlying response.
                    items.append({"role": role, "kind": "decision-result", "actor": "system"})
                    known_other += 1
                elif not initial:
                    initial = True
                elif not (is_parent and data.get("originPluginId") == "openspec-loop"
                          and data.get("requestId") in notice_ids):
                    actor = data.get("actor")
                    origin = actor.get("kind") if isinstance(actor, dict) else data.get("initiator")
                    if data.get("originPluginId") == "openspec-loop":
                        origin = None
                    if origin in ("user", "human"):
                        origin = "human"
                        known_human += 1
                    elif origin in ("agent", "driver", "system", "automation", "plugin"):
                        known_other += 1
                    else:
                        origin = "unknown"
                        unknown += 1
                    items.append({"role": role, "kind": "additional-input", "actor": origin})
            if event.get("type") not in ("system/interaction/lifecycle",
                                          "system/permissionGrant/lifecycle",
                                          "system/userQuestion/lifecycle"):
                continue
            interaction = data.get("interaction", data)
            key = (role, interaction.get("id", interaction.get("interactionId", event.get("seq"))))
            resolution = interaction.get("resolution")
            status = interaction.get("status")
            if resolution is None and status in ("pending", "requested", "open", "resolving"):
                pending.add(key)
                continue
            pending.discard(key)
            if resolution is None and status not in ("resolved", "approved", "answered"):
                continue
            if (resolution or {}).get("decision") in ("allow_once", "allow_for_session", "approved"):
                approvals.add(key)
            actor = (resolution or {}).get("actor", {})
            # Only positive attribution qualifies as automation. Stock records
            # often omit it; their decision/grantedPermissions alone prove none.
            if isinstance(actor, dict) and actor.get("kind") in ("automation", "system"):
                automated.add(key)
            elif key not in seen:
                seen.add(key)
                origin = interaction.get("origin") or {}
                decision = (origin.get("kind") == "plugin" and origin.get("pluginId") == "openspec-loop"
                            and origin.get("rendererId") == "openspec-loop-decision"
                            and (resolution or {}).get("kind") == "plugin_submitted")
                items.append({"role": role, "kind": "decision-response" if decision else "interaction-resolution",
                              "actor": "human" if isinstance(actor, dict) and actor.get("kind") == "user" else "unknown"})
                if isinstance(actor, dict) and actor.get("kind") == "user":
                    known_human += 1
                else:
                    unknown += 1
    return {"count": "unknown" if unknown or pending else known_human + known_other,
            "knownInterventionCount": known_human + known_other,
            "knownHumanCount": known_human, "unknownCount": unknown, "pendingCount": len(pending),
            "automatedCount": len(automated), "observedApprovals": len(approvals), "items": items}


def _turns(events, kind):
    return [e for e in events if e.get("type") == "turn/" + kind]


def _time(event):
    value = event.get("createdAt")
    return value if isinstance(value, (int, float)) else None


def _before(*values):
    return all(isinstance(v, (int, float)) for v in values) and all(a < b for a, b in zip(values, values[1:]))


def _usage(events_by_thread):
    roles, missing = [], []
    fields = ("totalTokens", "inputTokens", "outputTokens", "cachedInputTokens", "reasoningOutputTokens")
    for index, events in enumerate(events_by_thread.values()):
        role = "parent" if index == 0 else "child-" + str(index)
        rows = [e.get("data", {}).get("tokenUsage", {}).get("total", {})
                for e in events if e.get("type") == "thread/tokenUsage/updated"]
        totals = {key: value for key, value in (rows[-1] if rows else {}).items()
                  if key in fields and isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0}
        if totals:
            roles.append({"role": role, "tokens": totals})
        else:
            missing.append(role)
    return {"available": bool(roles), "complete": bool(roles) and not missing,
            "byRole": roles, "unavailableRoles": missing, "cost": "unavailable"}


def _event_before(first, second):
    if not first or not second:
        return False
    a, b = first.get("seq"), second.get("seq")
    if isinstance(a, int) and isinstance(b, int):
        first_time, second_time = _time(first), _time(second)
        return a < b and (first_time <= second_time if first_time is not None and second_time is not None else True)
    return _before(_time(first), _time(second))


def original_notice_request(event):
    data = event.get("data", {})
    return (event.get("type") == "client/turn/requested" and data.get("originPluginId") == "openspec-loop"
            and data.get("source") == "tell" and data.get("systemMessageKind") != "tool-result-delivered"
            and data.get("retryOfRequestId") is None
            and data.get("retryAttempt") is None)


def accepted_notice(events, notice):
    """Match one original BB request and acceptance to its actual turn."""
    request = notice.get("data", {}).get("requestId")
    if not isinstance(request, str) or not request or sum(event.get("type") == "client/turn/requested"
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
            "steered": _event_before(starts[0], notice)}


def completion_notices(events, parent, attempts):
    """Return one match or None per attempt, using only saved send receipts and BB events."""
    sequences = []
    for attempt in attempts:
        notice = attempt.get("notice", {})
        seq = notice.get("messageSequence")
        sequences.append(seq if parent and attempt.get("ownerThreadId") == parent and attempt.get("completion")
                         and notice.get("state") == "sent" and type(seq) is int else None)
    counts = Counter(sequences)
    rejected = {event.get("data", {}).get("requestId") for event in events if event.get("type") == "client/turn/rejected"}
    matches = []
    for attempt, seq in zip(attempts, sequences):
        candidates = [event for event in events if event.get("seq") == seq] if seq is not None and counts[seq] == 1 else []
        match = None
        if len(candidates) == 1:
            request, = candidates
            requested_at = _time(request)
            completed_at = attempt["completion"].get("at")
            claimed_at = attempt["notice"].get("at")
            # Time can disqualify a receipt. Only the sequence identifies its request.
            if (requested_at is not None and type(completed_at) in (int, float)
                    and type(claimed_at) in (int, float) and requested_at >= max(completed_at, claimed_at)
                    and original_notice_request(request) and request["data"].get("requestId") not in rejected):
                match = accepted_notice(events, request)
        matches.append(match)
    return matches


def notice_request_ids(matches):
    return {match["notice"]["data"]["requestId"] for match in matches if match}


def starting_notice(events, match):
    """Prove that the matched request was the only eligible input at turn start."""
    notice, start, accepted = (match[key] for key in ("notice", "start", "accepted"))
    target = notice["data"].get("target", {})
    if target.get("kind") != "new-turn" or not _event_before(notice, start):
        return False
    turn = start["scope"]["turnId"]
    requests = [event for event in events if event.get("type") == "client/turn/requested"]
    accepts = _turns(events, "input/accepted")
    rejected = [event for event in events if event.get("type") == "client/turn/rejected"]
    for other in accepts:
        if other is accepted or other.get("scope", {}).get("turnId") != turn:
            continue
        request_id = other.get("data", {}).get("clientRequestId")
        sources = [event for event in requests if request_id and event["data"].get("requestId") == request_id]
        if (len(sources) != 1 or not _event_before(start, sources[0]) or
                not _event_before(sources[0], other) or not _event_before(accepted, other)):
            return False
    for request in requests:
        if request is notice or _event_before(start, request):
            continue
        if not _event_before(request, start):
            return False
        data = request.get("data", {})
        request_id = data.get("requestId")
        if not request_id or sum(e["data"].get("requestId") == request_id for e in requests) != 1:
            return False
        inputs = [e for e in accepts if e.get("data", {}).get("clientRequestId") == request_id]
        refusals = [e for e in rejected if e.get("data", {}).get("requestId") == request_id]
        if inputs:
            handling = accepted_notice(events, request)
            if handling and not refusals and handling["end"] and _event_before(handling["end"], start):
                continue
            return False
        if (len(refusals) == 1 and _event_before(request, refusals[0]) and _event_before(refusals[0], start)):
            continue
        target = data.get("target", {})
        if not refusals and target.get("kind") == "steer" and target.get("expectedTurnId") not in (None, turn):
            continue
        return False
    return True


def provider_access(events_by_thread, parent, completions):
    """Return a proven access refusal, no observed refusal, or unknown (None)."""
    unknown = False
    for thread, events in events_by_thread.items():
        errors = [event for event in events if event.get("type") in
                  ("provider/error", "system/error", "client/turn/rejected")
                  and event.get("data", {}).get("willRetry") is not True]
        ends = _turns(events, "completed")
        for end in ends:
            if end.get("data", {}).get("status") != "failed":
                continue
            turn = end.get("scope", {}).get("turnId")
            causes = [event for event in errors if turn and event.get("scope", {}).get("turnId") == turn
                      and _event_before(event, end)]
            for event in causes:
                errors.remove(event)
            if not causes and "error" not in end.get("data", {}):
                continue
            accepted = [event for event in _turns(events, "input/accepted") if turn
                        and event.get("scope", {}).get("turnId") == turn and _event_before(event, end)]
            request_id = accepted[0]["data"].get("clientRequestId") if len(accepted) == 1 else None
            requests = [event for event in events if request_id and event.get("type") == "client/turn/requested"
                        and event.get("data", {}).get("requestId") == request_id]
            starts = [event for event in _turns(events, "started") if event.get("scope", {}).get("turnId") == turn]
            turn_ends = [event for event in ends if event.get("scope", {}).get("turnId") == turn]
            saved = completions.get(thread, {})
            ended_at = _time(end)
            matches_saved = (type(saved.get("at")) in (int, float) and
                             (saved.get("kind"), saved.get("requestId"), saved.get("turnId"), saved.get("at"))
                             == ("failed", request_id, turn, ended_at))
            if (len(causes) != 1 or len(requests) != 1 or len(starts) != 1 or len(turn_ends) != 1
                    or not _event_before(requests[0], starts[0])
                    or not _event_before(starts[0], accepted[0])
                    or not _event_before(accepted[0], causes[0])
                    or (thread != parent and not matches_saved)):
                unknown = True
                continue
            info = causes[0].get("data", {}).get("errorInfo")
            if not isinstance(info, dict):
                unknown = True
                continue
            if (info.get("category") == "unauthorized" or info.get("httpStatusCode") in (401, 403)
                    or info.get("providerCode") in ("model_not_found", "model_unavailable")):
                return True
            unknown |= info.get("category") in (None, "unknown")
        unknown |= bool(errors)
    return None if unknown else False


def _dispatching_advance(events, run_id, finished_at, dispatched_at):
    """Return the command window enclosing dispatch, False for no match, or None for ambiguous evidence."""
    from bb_live_revision import advances_run

    if not all(isinstance(value, (int, float)) for value in (finished_at, dispatched_at)):
        return None
    items = [(event, event.get("scope", {}).get("turnId"), event.get("data", {}).get("item", {}))
             for event in events if event.get("type") in ("item/started", "item/completed")]
    keys = {(turn, item.get("id")) for _, turn, item in items
            if item.get("type") == "commandExecution" and advances_run(item.get("command", ""), run_id)}
    if not keys:
        return False
    if len(keys) != 1:
        return None
    turn, item_id = keys.pop()
    if not turn or not isinstance(item_id, str) or not item_id:
        return None
    lifecycle = [event for event, scope, item in items if scope == turn and item.get("id") == item_id]
    starts = [event for event in lifecycle if event["type"] == "item/started"]
    ends = [event for event in lifecycle if event["type"] == "item/completed"]
    turn_ends = [event for event in _turns(events, "completed") if event.get("scope", {}).get("turnId") == turn]
    if len(starts) != 1 or len(ends) != 1 or len(turn_ends) != 1:
        return None
    start, end = starts[0], ends[0]
    command = start["data"]["item"]
    terminal = end["data"]["item"]
    if (command.get("type") != "commandExecution" or terminal.get("type") != "commandExecution"
            or terminal.get("command") != command.get("command")
            or terminal.get("status") not in ("completed", "failed", "interrupted")
            or _time(start) is None or _time(end) is None
            or not _event_before(start, end) or not _event_before(end, turn_ends[0])):
        return None
    if dispatched_at in (_time(start), _time(end)):
        return None
    return (start, end) if _before(finished_at, _time(start), dispatched_at, _time(end)) else False


def assess(evidence):
    """Evaluate independent BB observations; partial/ambiguous data never pass."""
    parent = evidence.get("parent")
    events_by_thread = evidence.get("events", {})
    events = events_by_thread.get(parent, [])
    attempts = evidence.get("attempts", [])
    completed, started = _turns(events, "completed"), _turns(events, "started")
    complete = evidence.get("eventsComplete") is True
    matches = completion_notices(events, parent, attempts) if complete else [None] * len(attempts)
    interventions = classify_interventions(events_by_thread, parent=parent, notice_ids=notice_request_ids(matches))
    assertions, missing = {}, []

    def check(name, value, available=True):
        assertions[name] = bool(value) if available else None
        if not available:
            missing.append(name)

    check("completeEventHistory", evidence.get("eventsComplete") is True,
          evidence.get("eventsComplete") is not None)
    check("twoPhaseAttempts", len(attempts) == 2)
    check("boundedParentTurns", 2 <= len(started) <= 3)
    check("noPendingInteractions", interventions["pendingCount"] == 0)
    check("fixtureResult", evidence.get("fixtureResult") is True, evidence.get("fixtureResult") is not None)
    check("noFallback", not any(e.get("type") == "provider/modelFallback"
                               for rows in events_by_thread.values() for e in rows))
    check("noDriverNudge", not evidence.get("driverNudges"))
    check("noUnexpectedThreads", evidence.get("threadCount") == 3, evidence.get("threadCount") is not None)
    if len(attempts) == 2:
        first, second = attempts
        children = [a.get("workerId") for a in attempts]
        check("exactAttemptChain", [a.get("phase") for a in attempts] == list(PHASES)
              and not any(a.get("continuePhases") or a.get("trigger") == "delegated" for a in attempts)
              and first.get("handoffId") and first["handoffId"] == second.get("handoffId")
              and first.get("predecessor") is None and second.get("predecessor") == first.get("runId")
              and all(len({a.get(key) for a in attempts} - {None}) == 2
                      for key in ("runId", "attempt", "callId")))
        check("sameParent", bool(parent) and all(a.get("ownerThreadId") == parent for a in attempts))
        check("distinctChildren", all(children) and len(set(children + [parent])) == 3)
        check("exactWorkerTurns", evidence.get("exactWorkerTurns") is True,
              evidence.get("exactWorkerTurns") is not None)
        check("acceptedResults", evidence.get("acceptedResults") is True,
              evidence.get("acceptedResults") is not None)
        check("requestedChildSelections", all(a.get("selection") == CHILD for a in attempts))
        check("noRetries", all(len(_turns(events_by_thread.get(child, []), "started")) == 1 for child in children))
        launch_turn = started[0].get("scope", {}).get("turnId") if started else None
        launch_ends = [event for event in completed if launch_turn and event.get("scope", {}).get("turnId") == launch_turn]
        end = launch_ends[0] if len(launch_ends) == 1 else {}
        first_finished = first.get("completion", {}).get("at")
        check("firstDispatchInsideLaunchTurn", bool(started) and
              _before(_time(started[0]), first.get("dispatchedAt"), _time(end)))
        check("firstTurnYielded", end.get("data", {}).get("status") == "completed")
        check("barrierAfterYield", _before(_time(end), evidence.get("barrierReleasedAt"), first_finished))
        review, apply = matches
        attributed = bool(review and apply)
        check("completionNoticeAttribution", attributed, attributed)
        window = (_dispatching_advance(events, first["runId"], first_finished, second.get("dispatchedAt"))
                  if complete else None)
        check("dispatchInsideExactAdvance", window, window is not None)
        from bb_live_revision import _advance_succeeded
        succeeded = bool(window and _advance_succeeded(window[1]["data"]["item"]))
        check("dispatchingAdvanceSucceeded", succeeded, bool(window))
        review_woke = bool(review and end.get("data", {}).get("status") == "completed"
                           and _before(_time(end), evidence.get("barrierReleasedAt"), first_finished)
                           and _event_before(end, review["notice"]) and len(started) > 1 and review["start"] is started[1]
                           and starting_notice(events, review))
        check("reviewWakeUp", review_woke, review_woke)
        advances_awakened_turn = bool(review_woke and succeeded
                                      and window[0]["scope"]["turnId"] == review["start"]["scope"]["turnId"]
                                      and _event_before(review["accepted"], window[0]))
        check("advanceAfterReviewOnAwakenedTurn", advances_awakened_turn, review_woke and window is not None)
        apply_ended = bool(apply and apply["end"])
        check("applyNoticeTurnEnded", apply_ended, bool(apply))
        # An accepted steer accounts for the input, but cannot explain a new turn.
        apply_turn = bool(apply and (
            (len(started) == 2 and apply["start"] is started[1]) or
            (len(started) == 3 and apply["start"] is started[2] and starting_notice(events, apply))))
        check("applyOnReviewTurnOrStartedThird", apply_turn, apply_turn)
        if review_woke and not apply_turn:
            interventions["count"] = "unknown"
        check("completionSendRecorded", first.get("notice", {}).get("state") == "sent",
              first.get("notice") is not None)
    elif not evidence.get("eventsComplete"):
        missing.append("continuationChain")

    check("noInterventions", interventions["count"] == 0, interventions["count"] != "unknown")
    effective = evidence.get("effective", {})
    selections = []
    for index, (thread, rows) in enumerate(events_by_thread.items()):
        expected = PARENT if thread == parent else CHILD
        values = effective.get(thread, [])
        complete = bool(values) and len(values) >= len(_turns(rows, "started"))
        check("effectiveSelection-" + str(index), complete and all(v == expected for v in values), complete)
        selections.append({"role": "parent" if thread == parent else "child-" + str(index),
                           "available": complete, "matches": all(v == expected for v in values) if complete else None,
                           "observed": [{"provider": v.get("provider") if v.get("provider") == "codex" else "unexpected",
                                         "model": v.get("model") if v.get("model") == PARENT["model"] else "unexpected",
                                         "reasoningLevel": v.get("reasoningLevel") if v.get("reasoningLevel") in
                                         ("none", "low", "medium", "high", "xhigh", "max") else "unexpected"}
                                        for v in values]})
    if not events_by_thread:
        missing.append("effectiveSelections")
    access_problem = provider_access(events_by_thread, parent, {
        attempt.get("workerId"): attempt.get("completion", {}) for attempt in attempts})
    if access_problem:
        missing.append("providerAccess")
    elif access_problem is None:
        missing.append("providerAccessAttribution")
    failed = any(value is False for value in assertions.values())
    status = "blocked" if access_problem else "inconclusive" if missing else "failed" if failed else "passed"
    return {"status": status, "outcome": "continued" if status == "passed" else
            "observed-behavioral-failure" if status == "failed" else "blocked/inconclusive",
            "assertions": assertions, "missingEvidence": missing,
            "interventionCount": interventions["count"], "interventions": interventions,
            "parentTurns": len(started),
            "childDispatches": sum(bool(a.get("workerId")) for a in attempts), "effectiveSelections": selections,
            "notificationOutcomes": [a.get("notice", {}).get("state") if a.get("notice", {}).get("state") in
                                     ("sending", "sent", "uncertain", "unavailable") else "unavailable" for a in attempts],
            "usage": _usage(events_by_thread)}


def effective_selections(instance, thread_id, events):
    """Read only the correlated native session's metadata and turn settings.

    Authentication is wholly owned by the native CLI. Never inspect auth files
    or unrelated sessions, and never persist raw native records in the report.
    """
    ids = {e.get("data", {}).get("providerThreadId") for e in events
           if e.get("type") == "thread/identity"}
    ids.discard(None)
    if len(ids) != 1:
        return []
    native_id = ids.pop()
    # Correlation IDs are used only to locate a native session, never as paths
    # supplied by model output. Restrict UUID characters before globbing.
    if not native_id or any(c not in "0123456789abcdef-" for c in native_id):
        return []
    home = Path(instance.env["CODEX_HOME"]).resolve()
    paths = [path for location in ("sessions", "archived_sessions")
             for path in (home / location).glob("**/*-" + native_id + ".jsonl")]
    if len(paths) != 1:
        return []
    values, provider = [], None
    with paths[0].open() as stream:
        for line in stream:
            try:
                row = json.loads(line)
            except ValueError:
                continue  # An in-progress final line will be read next poll.
            payload = row.get("payload", {})
            if row.get("type") == "session_meta" and payload.get("id") == native_id:
                provider = payload.get("model_provider")
            if row.get("type") == "turn_context":
                values.append({"provider": "codex" if provider == "openai" else "unexpected",
                               "model": payload.get("model"), "reasoningLevel": payload.get("effort")})
    info = instance.bb("thread", "show", thread_id)
    if info.get("thread", info).get("providerId") != "codex":
        return []
    return values


def preflight(instance, diagnostics=None, deadline=None):
    """Native login status plus the isolated execution host's exact catalog."""
    if diagnostics is None:
        diagnostics = {}
    diagnostics.update(available=False, catalogAvailable=False)
    if not instance.env.get("CODEX_HOME"):
        return "native-login-context-unavailable"
    codex = getattr(instance, "codex_executable", None) or shutil.which("codex", path=instance.env.get("PATH"))
    if not codex:
        return "codex-cli-unavailable"
    try:
        login = subprocess.run([codex, "login", "status"], env=instance.env,
                               cwd=instance.checkout, capture_output=True, text=True, timeout=15)
        if login.returncode or "Logged in" not in login.stdout + login.stderr:
            return "native-login-unavailable"
        if "Logged in using ChatGPT" not in login.stdout + login.stderr:
            return "native-chatgpt-login-unavailable"
        diagnostics["available"] = True
        instance.bb("plugin", "enable", "provider-codex")
        providers = instance.bb("provider", "list", "--machine", instance.machine["id"])
        if not any(p.get("id") == "codex" for p in providers):
            return "provider-unavailable"
        catalog_deadline = min(time.monotonic() + 30, deadline if deadline is not None else float("inf"))
        model = None
        for attempt in range(8):
            models = instance.bb("provider", "models", "codex", "--machine", instance.machine["id"],
                                 "--project", instance.project_id, "--selected-model", PARENT["model"])
            diagnostics["catalogAttempts"] = attempt + 1
            if isinstance(models, dict):
                models = models.get("models", [])
            model = next((m for m in models if m.get("id") == PARENT["model"] or m.get("model") == PARENT["model"]), None)
            if model or time.monotonic() >= catalog_deadline:
                break
            if attempt < 7:
                time.sleep(min(3, max(0, catalog_deadline - time.monotonic())))
        if not model:
            return "model-unavailable"
        levels = {x.get("reasoningEffort") if isinstance(x, dict) else x
                  for x in model.get("supportedReasoningEfforts", [])}
        if not {"low", "medium"}.issubset(levels):
            return "reasoning-unavailable"
        diagnostics["catalogAvailable"] = True
    except Exception:
        return "native-catalog-unavailable"
    return None


def _seed(instance):
    fixture = instance.checkout / "tests/fixtures/bb-live"
    shutil.copytree(FIXTURE, fixture)
    barrier = instance.root / "review-release"
    design = instance.checkout / "openspec/changes/show-greeting/design.md"
    check = shell_join([NODE, "tests/fixtures/bb-live/step.mjs", str(barrier)])
    with design.open("a") as out:
        out.write("\n## Agreed Review check\n\n"
                  f"During independent Review, run `{check}` "
                  "in the foreground before submitting the Review result. Wait for the driver "
                  "to release this read-only fixture barrier and record the successful check.\n")
    return barrier


def _generate_skills(instance, deadline):
    """Generate in a separate project without the live Codex home or the greeting plan."""
    root = instance.root / "skill-setup"
    home, project = root / "home", root / "project"
    config = home / ".config/openspec/config.json"
    config.parent.mkdir(parents=True)
    config.write_text(json.dumps({"profile": "custom", "workflows": list(SKILL_WORKFLOWS.values())}))
    project.mkdir()
    env = {"PATH": instance.env["PATH"], "HOME": str(home), "CODEX_HOME": str(home / ".codex"),
           "OPENSPEC_TELEMETRY": "0", "DO_NOT_TRACK": "1"}
    subprocess.run(["openspec", "init", "--scope", "project", "--tools", "codex",
                    "--profile", "custom", "--no-animation"], cwd=project, env=env,
                   stdin=subprocess.DEVNULL, capture_output=True, check=True, timeout=time_left(deadline))
    return project / ".agents/skills"


def _fixture_result(checkout):
    from bb_trial import greeting_outputs
    try:
        greeting_outputs(checkout)
    except (AssertionError, OSError, subprocess.SubprocessError, ValueError):
        return False
    return True


def run_live(instance, report, timeout=180):
    """Observe one Review and one Apply after a single authorized parent input."""
    from bb_live_revision import _rpc
    from bb_scripted_revision import saved_acceptance
    from bb_trial_evidence import phase_observation

    start = time.monotonic()
    live = report.setdefault("live", {})
    live.update(selected={"parent": PARENT.copy(), "children": CHILD.copy(), "serviceTier": "default"},
                authentication={"method": "native-codex-login", "available": False},
                usage={"available": False}, controls=[])
    deadline = start + min(max(float(timeout), 1), 300)
    reason = preflight(instance, diagnostics=live["authentication"], deadline=deadline)
    if reason:
        report["status"] = "blocked"
        live.update(outcome="blocked/inconclusive", blockedReason=reason,
                    missingEvidence=["live-execution"], parentTurns=0, childDispatches=0,
                    interventionCount=0, elapsedSeconds=round(time.monotonic() - start, 3))
        return
    live["authentication"]["available"] = True
    evidence = {"events": {}, "attempts": [], "effective": {}, "eventsComplete": None}
    known_threads = set()
    journal_workers = set()
    barrier = None
    operation = "seed-fixture"
    try:
        barrier = _seed(instance)
        operation = "generate-skills"
        generated = _generate_skills(instance, deadline)
        operation = "provision-skills"
        for phase, workflow in SKILL_WORKFLOWS.items():
            name = f"openspec-{workflow}-change"
            target = instance.checkout / ".agents/skills" / name
            try:
                shutil.copytree(generated / name, target)
                (target / "SKILL.md").read_bytes()
            except OSError:
                live.update(failedPhase=phase, failedSkill=name)
                raise
        operation = "configure-loop"
        instance.bb("plugin", "disable", "provider-retry")
        for phase in PHASES:
            _rpc(instance, "savePreferences", {"projectId": instance.project_id, "phases": [phase],
                                                "selection": CHILD})
        assignment = instance.root / "live-assignment.txt"
        assignment.write_text(
            "Use the installed openspec-loop skill. Authorize only Review and Apply. "
            "Start Review once for the prepared show-greeting change. "
            "Emit only the initial Review preview once on its own line and end your turn immediately. "
            "Do not monitor, sleep or poll. When BB sends Review completion, run "
            "bb openspec-loop advance <completed-review-run-id> --json with that exact completed Review run ID "
            "to launch Apply and end your turn quietly. On Apply completion report its outcome without advancing again. "
            "Do not retry, modify the plan or release the fixture barrier.\n")
        operation = "prepare-origin-environment"
        prepared = instance.bb("environment", "create", "--project", instance.project_id,
                               "--machine", instance.machine["id"], "--provider", "project-checkout",
                               "--inputs", json.dumps({"path": str(instance.checkout)}))
        operation = "check-launch-deadline"
        time_left(deadline)
        operation = "launch-parent"
        spawned = instance.bb("thread", "spawn", "--project", instance.project_id,
                              "--environment", prepared.get("environment", prepared)["id"],
                              "--provider", PARENT["provider"], "--model", PARENT["model"],
                              "--reasoning-level", PARENT["reasoningLevel"], "--service-tier", "default",
                              "--permission-mode", "accept-edits", "--prompt-file", str(assignment))
        parent = spawned.get("thread", spawned)["id"]
        evidence["parent"] = parent
        known_threads.add(parent)
        live["controls"].append({"kind": "initial-assignment", "actor": "driver"})
        while time.monotonic() < deadline:
            operation = "observe-thread-list"
            threads = instance.bb("thread", "list", "--project", instance.project_id,
                                  "--include-hidden", "--include-archived", "--limit", "100",
                                  timeout=min(55, time_left(deadline)))
            evidence["threadCount"] = len(threads)
            listed_threads = {t["id"] for t in threads}
            known_threads.update(listed_threads)
            evidence["events"] = {thread: instance.thread_events(thread, deadline=deadline)
                                  for thread in [parent, *sorted(known_threads - {parent})]}
            evidence["eventsComplete"] = True
            operation = "observe-loop-attempts"
            attempts = evidence["attempts"] = instance.loop_attempts(parent)
            journal_workers.update(a["workerId"] for a in attempts if a.get("workerId"))
            evidence["effective"] = {thread: effective_selections(instance, thread, rows)
                                     for thread, rows in evidence["events"].items()}
            parent_events = evidence["events"][parent]
            first = attempts[0] if attempts else {}
            review_events = evidence["events"].get(first.get("workerId"), [])
            gate_started = any(row.get("type") == "item/started"
                               and "tests/fixtures/bb-live/step.mjs" in row.get("data", {}).get("item", {}).get("command", "")
                               for row in review_events)
            if "barrierReleasedAt" not in evidence and gate_started and _turns(parent_events, "completed"):
                evidence["barrierReleasedAt"] = time.time_ns() / 1_000_000
                barrier.touch()
                live["controls"].append({"kind": "fixture-barrier-release", "actor": "driver",
                                         "sendsParentInput": False})
            completed_workers_observed = len(attempts) == 2 and all(
                a.get("completion") and a.get("workerId") in listed_threads for a in attempts)
            if completed_workers_observed:
                try:
                    for attempt in attempts:
                        phase_observation(instance, attempt, events=evidence["events"][attempt["workerId"]])
                except AssertionError:
                    evidence["exactWorkerTurns"] = False
                else:
                    evidence["exactWorkerTurns"] = True
                records = {record["id"]: record for record in instance.loop_records(parent)}
                entries = [saved_acceptance(records[a["handoffId"]], a) for a in attempts]
                evidence["acceptedResults"] = all(a and a["result"]["destination"] == "next" for a in entries)
                evidence["fixtureResult"] = _fixture_result(instance.checkout)
            assessment = assess(evidence)
            live.update(assessment)
            excessive = (len(attempts) > 2 or len(threads) > 3 or len(_turns(parent_events, "started")) > 3 or
                         any(len(_turns(rows, "started")) > 1 for t, rows in evidence["events"].items() if t != parent))
            if excessive or assessment["interventions"]["knownInterventionCount"] or assessment["interventions"]["pendingCount"]:
                live["stopReason"] = "excess-work" if excessive else "intervention-observed-or-needed"
                break
            # The parent history and journal can be newer than this iteration's inventory.
            if assessment["assertions"].get("applyNoticeTurnEnded") and completed_workers_observed:
                break
            time.sleep(.25)
        else:
            live["stopReason"] = "timeout"
        live.update(assess(evidence))
        if live.get("stopReason") and live["status"] == "passed":
            live.update(status="failed", outcome="observed-behavioral-failure")
        report["status"] = live["status"]
    except Exception as error:
        evidence["eventsComplete"] = None
        live.update(assess(evidence))
        reason = "setup-timeout" if operation == "check-launch-deadline" else "probe-observation-unavailable"
        live.update(status="inconclusive", outcome="blocked/inconclusive", lastOperation=operation,
                    exceptionType=type(error).__name__, stopReason=reason)
        report["status"] = "inconclusive"
    finally:
        for thread in sorted(known_threads | journal_workers, key=lambda thread: thread != evidence.get("parent")):
            try:
                instance.bb("thread", "stop", thread)
            except Exception:
                pass
        live["elapsedSeconds"] = round(time.monotonic() - start, 3)
