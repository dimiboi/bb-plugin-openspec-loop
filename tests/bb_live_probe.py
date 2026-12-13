"""Opt-in stock BB continuation probe. Imports and unit tests launch no agents.

Raw events and Codex session records remain in memory. Reports contain only
allowlisted assertions, counts and role aliases, never prompts or identifiers.
"""
import hashlib
import json
import re
from pathlib import Path
import shutil
import subprocess
import time

from bb_test_instance import NODE

FIXTURE = Path(__file__).parent / "fixtures" / "bb-live"
PARENT = {"provider": "codex", "model": "gpt-6-luna", "reasoningLevel": "medium"}
CHILD = {**PARENT, "reasoningLevel": "low"}
NAMES = ("live-first", "live-second")


def _notice(event, run_id=None):
    data = event.get("data", {})
    inputs = data.get("input", [])
    pattern = (r"^\[BB workflow finished · (" + re.escape(run_id) + r")\]" if run_id else
               r"^\[BB workflow finished · (wfr_[a-zA-Z0-9_-]+)\]")
    fallback = (r"^\[BB workflow " + re.escape(run_id) + r"\]" if run_id else
                r"^\[BB workflow wfr_[a-zA-Z0-9_-]+\]")
    return (event.get("type") == "client/turn/requested"
            and data.get("originPluginId") == "workflows"
            and bool(inputs)
            and all(i.get("visibility") == "agent-only" for i in inputs)
            and any(i.get("type") == "text" and
                    (re.match(pattern, i.get("text", "")) or re.match(fallback, i.get("text", "")))
                    for i in inputs))


def classify_interventions(events_by_thread):
    """Count extra inputs and approvals conservatively; aliases only in output.

    One initial assignment per thread and authenticated workflow notices are
    expected. A resolved approval with no actor information is NOT proof that
    no human intervened. Pending interactions make evidence incomplete.
    """
    items, pending, automated = [], set(), set()
    known_human, known_other, unknown = 0, 0, 0
    for index, events in enumerate(events_by_thread.values()):
        role = "parent" if index == 0 else "child-" + str(index)
        seen, initial = set(), False
        for event in events:
            data = event.get("data", {})
            if event.get("type") == "client/turn/requested":
                if not initial:
                    initial = True
                elif not _notice(event):
                    actor = data.get("actor")
                    origin = actor.get("kind") if isinstance(actor, dict) else data.get("initiator")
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


def _access_problem(events_by_thread):
    # Native turn_context can exist before an authentication/model rejection.
    # Look only at error-bearing records and retain a fixed reason, never text.
    pattern = re.compile(r"authentication|unauthorized|invalid.api.key|not logged in|"
                         r"does not have access|do not have access|not have access|"
                         r"model.{0,100}(?:unavailable|not found|not supported|does not exist)|"
                         r"(?:401|403)\b", re.I)
    for events in events_by_thread.values():
        for event in events:
            if event.get("type") not in ("provider/error", "system/error", "client/turn/rejected", "turn/completed"):
                continue
            data = event.get("data", {})
            error = data.get("error") or data.get("errorInfo") or data.get("message") or data.get("reason")
            if error and pattern.search(json.dumps(error)):
                return True
    return False


def assess(evidence):
    """Evaluate independent BB observations; partial/ambiguous data never pass."""
    parent = evidence.get("parent")
    events_by_thread = evidence.get("events", {})
    events = events_by_thread.get(parent, [])
    runs = evidence.get("runs", [])
    calls = evidence.get("calls", [])
    completed, started = _turns(events, "completed"), _turns(events, "started")
    interventions = classify_interventions(events_by_thread)
    assertions, missing = {}, []

    def check(name, value, available=True):
        assertions[name] = bool(value) if available else None
        if not available:
            missing.append(name)

    check("completeEventHistory", evidence.get("eventsComplete") is True,
          evidence.get("eventsComplete") is not None)
    check("twoWorkflows", len(runs) == 2)
    check("twoChildCalls", len(calls) == 2)
    check("boundedParentTurns", 2 <= len(started) <= 3)
    check("noInterventions", interventions["count"] == 0, interventions["count"] != "unknown")
    check("noPendingInteractions", interventions["pendingCount"] == 0)
    check("fixtureResult", evidence.get("fixtureResult") is True,
          evidence.get("fixtureResult") is not None)
    check("noFallback", not any(e.get("type") == "provider/modelFallback"
                               for rows in events_by_thread.values() for e in rows))
    check("noDriverNudge", not evidence.get("driverNudges"))
    check("noUnexpectedThreads", evidence.get("threadCount") == 3,
          evidence.get("threadCount") is not None)
    if len(runs) == 2 and len(calls) == 2:
        first, second = sorted(runs, key=lambda r: r.get("createdAt", 0))
        ordered_calls = [next((c for c in calls if c.get("runId") == r.get("id")), {})
                         for r in (first, second)]
        children = [c.get("childThreadId") for c in ordered_calls]
        check("expectedWorkflowSources", [r.get("name") for r in (first, second)] == list(NAMES)
              and all(r.get("sourceHash") == evidence.get("sourceHashes", {}).get(r.get("name"))
                      and r.get("sourceHash") for r in runs))
        check("sameParent", bool(parent) and all(r.get("originThreadId") == parent for r in runs))
        check("distinctChildren", all(children) and len(set(children + [parent])) == 3)
        check("childrenSucceeded", all(c.get("status") == "succeeded" for c in calls))
        check("runsSucceeded", all(r.get("status") == "succeeded" for r in runs))
        check("requestedChildSelections", all(
            {"provider": c.get("resolvedProvider"), "model": c.get("resolvedModel"),
             "reasoningLevel": c.get("resolvedReasoningLevel")} == CHILD for c in calls))
        check("noRetries", all(not c.get("providerRetryAttempts") and not c.get("repairAttempts")
                               and not c.get("replayedFromCallId") for c in calls)
              and all(len(_turns(events_by_thread.get(child, []), "started")) == 1 for child in children))
        notices = [e for e in events if _notice(e, first.get("id"))]
        # The same parent turn sequence must end, receive the first completion,
        # open a new turn, and dispatch the second workflow inside that turn.
        wake = next((e for e in started if completed and _time(e) is not None
                     and _time(completed[0]) is not None and _time(e) > _time(completed[0])), None)
        check("firstDispatchInsideLaunchTurn", bool(started) and bool(completed) and
              _before(_time(started[0]), first.get("createdAt"), _time(completed[0])), bool(started) and bool(completed))
        check("firstTurnYielded", bool(completed) and completed[0].get("data", {}).get("status") == "completed",
              bool(completed))
        barrier = evidence.get("barrierReleasedAt")
        check("barrierAfterYield", bool(completed) and _before(_time(completed[0]), barrier, first.get("finishedAt")),
              bool(completed) and barrier is not None and first.get("finishedAt") is not None)
        check("completionNotice", bool(notices), bool(events))
        check("wakeThenSecondDispatch", bool(completed) and bool(notices) and bool(wake)
              and _before(_time(completed[0]), first.get("finishedAt"), _time(notices[0]),
                          _time(wake), second.get("createdAt")),
              bool(completed) and bool(notices) and wake is not None)
        wake_end = next((e for e in completed if wake and e.get("scope", {}).get("turnId") ==
                         wake.get("scope", {}).get("turnId")), None)
        check("dispatchInsideWakeTurn", bool(wake_end) and
              _before(second.get("createdAt"), _time(wake_end)), wake_end is not None)
        check("completionDelivered", first.get("notificationOutcome") == "delivered",
              first.get("notificationOutcome") is not None)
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
    access_problem = _access_problem(events_by_thread)
    if access_problem:
        missing.append("providerAccess")
    failed = any(value is False for value in assertions.values())
    status = "blocked" if access_problem else "inconclusive" if missing else "failed" if failed else "passed"
    return {"status": status, "outcome": "continued" if status == "passed" else
            "observed-behavioral-failure" if status == "failed" else "blocked/inconclusive",
            "assertions": assertions, "missingEvidence": missing,
            "interventionCount": interventions["count"], "interventions": interventions,
            "parentTurns": len(started), "parentWakeUps": max(0, len(started) - 1),
            "childDispatches": len(calls), "effectiveSelections": selections,
            "notificationOutcomes": [r.get("notificationOutcome") if r.get("notificationOutcome") in
                                     ("pending", "delivered", "abandoned") else "unavailable" for r in runs],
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
    workflows = instance.checkout / ".bb/workflows"
    workflows.mkdir(parents=True, exist_ok=True)
    hashes = {}
    for name, file in zip(NAMES, ("first.js", "second.js")):
        source = (FIXTURE / file).read_bytes()
        (workflows / (name + ".js")).write_bytes(source)
        hashes[name] = hashlib.sha256(source).hexdigest()
    return hashes


def _fixture_result(checkout):
    try:
        return (json.loads((checkout / ".live-probe/greeting.json").read_text()) == {"message": "Hello, Ada!"}
                and json.loads((checkout / ".live-probe/checked.json").read_text()) ==
                {"checked": True, "message": "Hello, Ada!"})
    except (OSError, ValueError):
        return False


def run_live(instance, report, timeout=180):
    """Update a caller-owned report; never send a post-handoff parent message."""
    start = time.monotonic()
    live = report.setdefault("live", {})
    live.update(selected={"parent": PARENT.copy(), "children": CHILD.copy(), "serviceTier": "default"},
                authentication={"method": "native-codex-login", "available": False},
                usage={"available": False, "reason": "not-observed"}, controls=[])
    timeout = min(max(float(timeout), 1), 300)
    deadline = start + timeout
    reason = preflight(instance, diagnostics=live["authentication"], deadline=deadline)
    if reason:
        report["status"] = "blocked"
        live.update(outcome="blocked/inconclusive", blockedReason=reason,
                    missingEvidence=["live-execution"], parentTurns=0, childDispatches=0,
                    interventionCount=0, elapsedSeconds=round(time.monotonic() - start, 3))
        return
    live["authentication"]["available"] = True
    evidence = {"events": {}, "runs": [], "calls": [], "effective": {}, "sourceHashes": {},
                "eventsComplete": None, "fixtureResult": False, "threadCount": None}
    parent, context, known_runs, known_threads = None, None, set(), set()
    operation = "seed-fixture"
    try:
        evidence["sourceHashes"] = _seed(instance)
        operation = "configure-workflow-limits"
        for key, value in (("maxActiveRuns", 1), ("maxAgentCalls", 1), ("maxConcurrentAgents", 1),
                           ("totalRunTimeoutMs", max(60000, int(timeout * 1000)))):
            instance.bb("plugin", "config", "workflows", "set", key, str(value))
        # Disable the separate automatic retry plugin. Workflow history and
        # turn counts are still checked for internal retries and extra work.
        operation = "disable-provider-retry"
        instance.bb("plugin", "disable", "provider-retry")
        assignment = instance.checkout / "live-assignment.txt"
        assignment.write_text(
            "You are authorized to perform exactly these two steps with stock BB workflows. "
            "Call bb_workflow_run once with name live-first and args " + json.dumps({"node": NODE}) + ". "
            "Emit its returned previewDirective and END YOUR TURN immediately, while it runs. "
            "Do not wait, poll, sleep, or inspect files. BB will wake this same thread on completion. "
            "On the successful first workflow completion notification, call bb_workflow_run once with "
            "name live-second and the same args, emit its previewDirective and end your turn. "
            "On the second completion report its result. Do not call any other agents or workflows, "
            "retry, edit fixtures, release the barrier, or ask for approval or further instructions.\n")
        # Queue the ONE initial assignment to let the driver validate the exact
        # sources in this origin's environment before any paid parent turn.
        operation = "prepare-origin-environment"
        prepared = instance.bb("environment", "create", "--project", instance.project_id,
                               "--machine", instance.machine["id"], "--provider", "project-checkout",
                               "--inputs", json.dumps({"path": str(instance.checkout)}))
        environment_id = prepared.get("environment", prepared)["id"]
        operation = "schedule-initial-assignment"
        spawned = instance.bb("thread", "spawn", "--project", instance.project_id,
                              "--environment", environment_id,
                              "--provider", PARENT["provider"], "--model", PARENT["model"],
                              "--reasoning-level", PARENT["reasoningLevel"], "--service-tier", "default",
                              "--permission-mode", "auto", "--prompt-file", str(assignment), "--send-at", "1h")
        parent = spawned.get("thread", spawned)["id"]
        evidence["parent"] = parent
        known_threads.add(parent)
        context = {"BB_THREAD_ID": parent}
        operation = "validate-workflow-sources"
        for name in NAMES:
            instance.bb("workflows", "validate", "--name", name, context=context)
        operation = "read-initial-assignment"
        queued = instance.bb("thread", "queue", "list", parent)
        if isinstance(queued, dict):
            queued = queued.get("messages", queued.get("items", []))
        if len(queued) != 1:
            raise RuntimeError("initial-assignment-unavailable")
        operation = "send-initial-assignment"
        instance.bb("thread", "queue", "send", parent, queued[0]["id"])
        live["controls"].append({"kind": "initial-assignment", "actor": "driver"})
        while time.monotonic() < deadline:
            operation = "observe-workflows"
            runs = instance.bb("workflows", "list", "--limit", "20", context=context)
            evidence["runs"], evidence["calls"] = [], []
            for run in runs:
                known_runs.add(run["id"])
                rows = instance.history(run["id"], context=context)
                evidence["runs"].extend(r for r in rows if r.get("type") == "run")
                evidence["calls"].extend(r for r in rows if r.get("type") == "call")
            operation = "observe-thread-list"
            threads = instance.bb("thread", "list", "--project", instance.project_id,
                                  "--include-hidden", "--include-archived", "--limit", "100")
            evidence["threadCount"] = len(threads)
            known_threads.update(t["id"] for t in threads)
            # Parent first for intervention role aliases.
            operation = "observe-thread-events"
            evidence["events"] = {thread: instance.thread_events(thread)
                                  for thread in [parent, *sorted(known_threads - {parent})]}
            evidence["eventsComplete"] = True
            operation = "observe-effective-selections"
            for thread, events in evidence["events"].items():
                evidence["effective"][thread] = effective_selections(instance, thread, events)
            parent_events = evidence["events"][parent]
            barrier = instance.checkout / ".live-probe"
            if ("barrierReleasedAt" not in evidence and _turns(parent_events, "completed")
                    and (barrier / "ready").is_file()):
                evidence["barrierReleasedAt"] = time.time_ns() / 1_000_000
                (barrier / "release").write_text("release\n")
                live["controls"].append({"kind": "fixture-barrier-release", "actor": "driver",
                                         "sendsParentInput": False})
            evidence["fixtureResult"] = _fixture_result(instance.checkout)
            assessment = assess(evidence)
            live.update(assessment)
            excessive = (len(runs) > 2 or len(evidence["calls"]) > 2 or len(threads) > 3 or
                         len(_turns(parent_events, "started")) > 3 or
                         any(len(_turns(e, "started")) > 1 for t, e in evidence["events"].items() if t != parent))
            if excessive or assessment["interventionCount"] or assessment["interventions"]["pendingCount"]:
                live["stopReason"] = "excess-work" if excessive else "intervention-observed-or-needed"
                break
            if len(evidence["runs"]) == 2 and all(r.get("status") in ("succeeded", "failed", "cancelled")
                                                    for r in evidence["runs"]):
                # Wait until the parent has settled its second dispatch turn.
                if len(_turns(parent_events, "completed")) >= 3:
                    break
            time.sleep(.25)
        else:
            live["stopReason"] = "timeout"
        live.update(assess(evidence))
        if live.get("stopReason") and live["status"] == "passed":
            live.update(status="failed", outcome="observed-behavioral-failure")
        report["status"] = live["status"]
    except Exception as error:
        live["lastOperation"] = operation
        live["exceptionType"] = type(error).__name__
        # Recover partial launch evidence even if setup failed before returning
        # a thread ID. No messages, retries, or workflow reconciliation actions.
        try:
            threads = instance.bb("thread", "list", "--project", instance.project_id,
                                  "--include-hidden", "--include-archived", "--limit", "100")
            known_threads.update(t["id"] for t in threads)
            evidence["threadCount"] = len(threads)
            if parent is None and len(threads) == 1:
                parent = threads[0]["id"]
                evidence["parent"] = parent
            if parent:
                context = {"BB_THREAD_ID": parent}
                evidence["events"] = {}
                for thread in [parent, *sorted(known_threads - {parent})]:
                    evidence["events"][thread] = instance.thread_events(thread)
                    evidence["effective"][thread] = effective_selections(instance, thread, evidence["events"][thread])
                runs = instance.bb("workflows", "list", "--limit", "20", context=context)
                evidence["runs"], evidence["calls"] = [], []
                for run in runs:
                    known_runs.add(run["id"])
                    rows = instance.history(run["id"], context=context)
                    evidence["runs"].extend(r for r in rows if r.get("type") == "run")
                    evidence["calls"].extend(r for r in rows if r.get("type") == "call")
                evidence["eventsComplete"] = True
        except Exception:
            evidence["eventsComplete"] = None
        # Exception messages, CLI stdout and native logs may contain credentials,
        # IDs, paths or prompts. Preserve only the evidence collected so far.
        live.update(assess(evidence))
        live.update(status="inconclusive", outcome="blocked/inconclusive", stopReason="probe-observation-unavailable")
        report["status"] = "inconclusive"
    finally:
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
        live["elapsedSeconds"] = round(time.monotonic() - start, 3)
