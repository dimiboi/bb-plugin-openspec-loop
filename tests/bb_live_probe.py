"""Opt-in Loop parent wake-up probe. Imports and unit tests launch no agents.

Raw events and Codex session records remain in memory. Reports contain only
allowlisted assertions, counts and role aliases, never prompts or identifiers.
"""
import json
import re
from shlex import join as shell_join
from pathlib import Path
import shutil
import subprocess
import time

from bb_test_instance import NODE

FIXTURE = Path(__file__).parent / "fixtures" / "bb-live"
PARENT = {"provider": "codex", "model": "gpt-6-luna", "reasoningLevel": "medium"}
CHILD = {**PARENT, "reasoningLevel": "low"}
PHASES = ("Review", "Apply")


def loop_notice_request(event):
    data = event.get("data", {})
    inputs = data.get("input", [])
    return (event.get("type") == "client/turn/requested"
            and data.get("originPluginId") == "openspec-loop"
            and data.get("retryOfRequestId") is None
            and data.get("retryAttempt") is None
            and len(inputs) == 1
            and inputs[0].get("visibility") == "agent-only"
            and inputs[0].get("type") == "text")


def fixture_notice(event, run_id=None):
    """Check the deterministic fixture's expected payload after checking BB origin."""
    run = re.escape(run_id) if run_id else r"loop_[\w-]+"
    pattern = rf"^OpenSpec Loop (Review|Revise|Apply|Verify|Archive) run {run} ended \(\w+\)\."
    return loop_notice_request(event) and bool(re.match(pattern, event["data"]["input"][0].get("text", "")))


def classify_interventions(events_by_thread, *, parent=None, notice_ids=()):
    """Count extra inputs and approvals conservatively; aliases only in output.

    One initial assignment per thread and correlated Loop notices are
    expected. A resolved approval with no actor information is NOT proof that
    no human intervened. Pending interactions make evidence incomplete.
    """
    items, pending, automated = [], set(), set()
    known_human, known_other, unknown = 0, 0, 0
    for index, (thread, events) in enumerate(events_by_thread.items()):
        is_parent = (index == 0 if parent is None else thread == parent)
        role = "parent" if is_parent else "child-" + str(index)
        seen, initial = set(), False
        for event in events:
            data = event.get("data", {})
            if event.get("type") == "client/turn/requested":
                if not initial:
                    initial = True
                elif not (is_parent and loop_notice_request(event) and data.get("requestId") in notice_ids):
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
            if resolution is None and status in ("pending", "requested", "open"):
                pending.add(key)
                continue
            pending.discard(key)
            if resolution is None and status not in ("resolved", "approved", "answered"):
                continue
            actor = (resolution or {}).get("actor", {})
            # Only positive attribution qualifies as automation. Stock records
            # often omit it; their decision/grantedPermissions alone prove none.
            if isinstance(actor, dict) and actor.get("kind") in ("automation", "system"):
                automated.add(key)
            elif key not in seen:
                seen.add(key)
                items.append({"role": role, "kind": "interaction-resolution",
                              "actor": "human" if isinstance(actor, dict) and actor.get("kind") == "user" else "unknown"})
                if isinstance(actor, dict) and actor.get("kind") == "user":
                    known_human += 1
                else:
                    unknown += 1
    return {"count": "unknown" if unknown or pending else known_human + known_other,
            "knownInterventionCount": known_human + known_other,
            "knownHumanCount": known_human, "unknownCount": unknown, "pendingCount": len(pending),
            "automatedCount": len(automated), "items": items}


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


def provider_access(events_by_thread, parent, completions):
    """Return a proven access refusal, no observed refusal, or unknown (None)."""
    unknown = False
    for thread, events in events_by_thread.items():
        errors = [event for event in events if event.get("type") in
                  ("provider/error", "system/error", "client/turn/rejected")
                  and event.get("data", {}).get("willRetry") is not True]
        for end in _turns(events, "completed"):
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
            saved = completions.get(thread, {})
            if (len(causes) != 1 or len(requests) != 1 or len(starts) != 1
                    or not _event_before(requests[0], accepted[0])
                    or not _event_before(starts[0], causes[0])
                    or (thread != parent and (saved.get("kind"), saved.get("requestId"), saved.get("turnId"))
                        != ("failed", request_id, turn))):
                unknown = True
                continue
            info = causes[0].get("data", {}).get("errorInfo", {})
            if (info.get("category") == "unauthorized" or info.get("httpStatusCode") in (401, 403)
                    or info.get("providerCode") in ("model_not_found", "model_unavailable")):
                return True
            unknown |= info.get("category") in (None, "unknown")
        unknown |= bool(errors)
    return None if unknown else False


def assess(evidence):
    """Evaluate independent BB observations; partial/ambiguous data never pass."""
    parent = evidence.get("parent")
    events_by_thread = evidence.get("events", {})
    events = events_by_thread.get(parent, [])
    attempts = evidence.get("attempts", [])
    completed, started = _turns(events, "completed"), _turns(events, "started")
    from bb_live_revision import advances_run, completion_handling
    handling_by_run = completion_handling(events, [
        {"id": attempt.get("runId"), "originThreadId": attempt.get("ownerThreadId"),
         "finishedAt": attempt.get("completion", {}).get("at"),
         "notificationOutcome": attempt.get("notice", {}).get("state")}
        for attempt in attempts], parent, controls=("advance", "status"))
    interventions = classify_interventions(events_by_thread, parent=parent, notice_ids=[
        handling["notice"]["data"]["requestId"] for handling in handling_by_run.values()])
    assertions, missing = {}, []

    def check(name, value, available=True):
        assertions[name] = bool(value) if available else None
        if not available:
            missing.append(name)

    check("completeEventHistory", evidence.get("eventsComplete") is True,
          evidence.get("eventsComplete") is not None)
    check("twoPhaseAttempts", len(attempts) == 2)
    check("boundedParentTurns", 2 <= len(started) <= 3)
    check("noInterventions", interventions["count"] == 0, interventions["count"] != "unknown")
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
        handling = handling_by_run.get(first["runId"])
        end = completed[0] if completed else {}
        first_finished = first.get("completion", {}).get("at")
        check("firstDispatchInsideLaunchTurn", bool(started) and
              _before(_time(started[0]), first.get("dispatchedAt"), _time(end)))
        check("firstTurnYielded", end.get("data", {}).get("status") == "completed")
        check("barrierAfterYield", _before(_time(end), evidence.get("barrierReleasedAt"), first_finished))
        check("completionNoticeAccepted", bool(handling) and not handling["steered"])
        check("wakeThenSecondDispatch", bool(handling) and
              _before(_time(end), first_finished, _time(handling["notice"]),
                      _time(handling["start"]), second.get("dispatchedAt")))
        advances = []
        if handling:
            turn = handling["start"].get("scope", {}).get("turnId")
            for event in events:
                if event.get("scope", {}).get("turnId") != turn:
                    continue
                item = event.get("data", {}).get("item", {})
                if item.get("type") != "commandExecution" or not advances_run(item.get("command", ""), first["runId"]):
                    continue
                if event["type"] == "item/started" and _event_before(handling["accepted"], event):
                    advances.append(event)
            check("dispatchInsideExactAdvance", len(advances) == 1 and
                  _time(advances[0]) <= second.get("dispatchedAt", -1)
                  and _before(second.get("dispatchedAt"), _time(handling["end"] or {})))
        else:
            check("dispatchInsideExactAdvance", False)
        check("completionDelivered", first.get("notice", {}).get("state") == "sent",
              first.get("notice") is not None)
    elif not evidence.get("eventsComplete"):
        missing.append("continuationChain")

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
            "parentTurns": len(started), "parentWakeUps": max(0, len(started) - 1),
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
    barrier = None
    operation = "seed-fixture"
    try:
        barrier = _seed(instance)
        operation = "configure-loop"
        instance.bb("plugin", "disable", "provider-retry")
        _rpc(instance, "savePreferences", {"projectId": instance.project_id, "phases": list(PHASES),
                                            "selection": CHILD})
        assignment = instance.root / "live-assignment.txt"
        assignment.write_text(
            "Use the installed openspec-loop skill. Start Review once for the prepared show-greeting change. "
            "Return its preview and end your turn immediately. Do not monitor, sleep or poll. "
            "When BB sends Review completion, run bb openspec-loop advance with that exact completed run ID "
            "to launch Apply; emit the new preview and end your turn. On Apply completion inspect the exact completed "
            "run ID with bb openspec-loop status and report its outcome without advancing. Authorize only those two "
            "phases. Do not retry, modify the plan or release the fixture barrier.\n")
        operation = "prepare-origin-environment"
        prepared = instance.bb("environment", "create", "--project", instance.project_id,
                               "--machine", instance.machine["id"], "--provider", "project-checkout",
                               "--inputs", json.dumps({"path": str(instance.checkout)}))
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
                                  "--include-hidden", "--include-archived", "--limit", "100")
            evidence["threadCount"] = len(threads)
            known_threads.update(t["id"] for t in threads)
            evidence["events"] = {thread: instance.thread_events(thread, deadline=deadline)
                                  for thread in [parent, *sorted(known_threads - {parent})]}
            evidence["eventsComplete"] = True
            operation = "observe-loop-attempts"
            attempts = evidence["attempts"] = instance.loop_attempts(parent)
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
            if len(attempts) == 2 and all(a.get("completion") and a.get("workerId") in evidence["events"] for a in attempts):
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
            if len(attempts) == 2 and len(_turns(parent_events, "completed")) == 3:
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
        live.update(status="inconclusive", outcome="blocked/inconclusive", lastOperation=operation,
                    exceptionType=type(error).__name__, stopReason="probe-observation-unavailable")
        report["status"] = "inconclusive"
    finally:
        for thread in sorted(known_threads, key=lambda thread: thread != evidence.get("parent")):
            try:
                instance.bb("thread", "stop", thread)
            except Exception:
                pass
        live["elapsedSeconds"] = round(time.monotonic() - start, 3)
