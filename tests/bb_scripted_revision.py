"""Real BB accepted Apply response-loss regressions on the portable greeting repo."""
import hashlib
import json
from pathlib import Path
import sqlite3

from bb_test_instance import NODE, REPO, until
from bb_trial import fixture_events, greeting_outputs, require


def configure_revision_fixture(instance, scope="within", delivery="lost", cli_mode="json", notices="concurrent"):
    """Configure workers only; callers own parent launch and notice injection.

    ``single`` notices never hold the response or inject driver controls, so this
    entry point is also usable by a native parent. The fault is after a successful
    Loop phase result, before ACP returns that accepted result to stock.
    """
    if scope not in ("within", "beyond") or delivery not in ("lost", "delivered"):
        raise ValueError("Unsupported revision fixture variant")
    if cli_mode not in ("json", "text") or notices not in ("single", "concurrent"):
        raise ValueError("Unsupported revision fixture delivery")
    root, bb = instance.root, instance.bb
    (root / "greeting-control").touch()
    (root / "revision-config.json").write_text(json.dumps(dict(
        scope=scope, delivery=delivery, cliMode=cli_mode, notices=notices)))
    bb("plugin", "enable", "provider-acp")
    agent = dict(id="loop-fixture", displayName="Loop fixture", command=NODE,
        args=[str(REPO / "tests/fixtures/agent.mjs")], env={"LOOP_FIXTURE_ROOT": str(root)},
        nativeReasoning=dict(configId="reasoning", supportedLevels=["medium"], defaultLevel="medium"),
        nativeSkillRoots={"project": ["fixture-skills"]})
    bb("plugin", "config", "provider-acp", "set", "customAgents", json.dumps([agent]))
    return "acp-loop-fixture"


def compact_verify_artifact(record, run, call, outcome):
    """Independently bind the small stock receipt to every saved Verify check."""
    latest = record.get("latest", {})
    result = latest.get("result", {})
    expected_checks = json.loads((REPO / "tests/fixtures/greeting-verify-checks.json").read_text())
    route = dict(kind=result.get("kind"), **({"retryable": True} if result.get("retryable") is True else {}),
        **({"reroute": result["reroute"]} if result.get("reroute") else {}), **({"stop": True} if latest.get("stop") else {}))
    payload = dict(version=2, handoff=record.get("id"), attempt=latest.get("attempt"), run=run.get("id"),
        call=latest.get("call"), worker=latest.get("child"), phase=latest.get("phase"),
        fingerprint=latest.get("fingerprint"), result=result, route=route)
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
    expected_receipt = dict(receipt="loop-rc-v1:" + digest, **route)
    return dict(
        compactVerifyReceipt=call.get("result") == expected_receipt,
        verifyReceiptIdentity=latest.get("phase") == call.get("phase") == "Verify"
            and latest.get("call") == call.get("id") and latest.get("child") == call.get("childThreadId")
            and latest.get("attempt") == run.get("args", {}).get("attempt")
            and call.get("source") == "live"
            and record.get("id") == run.get("args", {}).get("handoff"),
        allAcceptedVerifyChecksPreserved=len(expected_checks) == 7 and result.get("checks") == expected_checks
            and record.get("evidence", {}).get("Verify", {}).get("result") == result
            and record.get("checks") == expected_checks and outcome.get("checks") == expected_checks,
    )


def unopened_verify_artifact(record, worker, run):
    """The read clearance exists, but an omitted digest authorizes no phase work."""
    clearance = record.get("clearance", {})
    call = clearance.get("call")
    grants = [grant for grant in record.get("writerEvidence", {}).get("grants", [])
              if grant.get("run") == run and grant.get("call") == call]
    return (record.get("workflowId") == run and clearance.get("phase") == "Verify"
        and clearance.get("child") == worker and bool(call) and not clearance.get("opened")
        and record.get("latest", {}).get("call") != call
        and record.get("evidence", {}).get("Verify", {}).get("call") != call
        and len(grants) == 1 and grants[0].get("child") == worker and grants[0].get("phase") == "Verify")


def _handoff_record(instance, handoff):
    with sqlite3.connect(instance.root / "instance/plugins/openspec-loop/data.db") as database:
        return json.loads(database.execute("SELECT body FROM workflow_handoffs WHERE id=?", (handoff,)).fetchone()[0])


def _events(instance):
    events = fixture_events(instance.root)
    if any(e.get("action") == "error" for e in events):
        raise AssertionError("Scripted revision worker failed")
    return events


def run_scripted_revision(instance, report, timeout=180, scope="within", delivery="lost", cli_mode="json"):
    root, bb = instance.root, instance.bb
    report["scenario"] = "scripted-apply-revision"
    summary = report["revision"] = dict(scope=scope, delivery=delivery, cliMode=cli_mode,
        paidModelCalls=0, interventionCount="unknown", assertions={}, controls=[])
    def check(name, condition):
        summary["assertions"][name] = bool(condition)
        require(report, name, condition)
    configure_revision_fixture(instance, scope, delivery, cli_mode)
    hold = root / "hold-revision-response"
    hold.touch()
    revise_hold = root / "hold-first-revise"
    # Only a lost reply ends the first run before Revise. Holding an in-run Revise would block its own notice.
    if delivery == "lost":
        revise_hold.touch()
    opened_hold = root / "hold-opened-correction"
    opened_hold.touch()
    parent = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
        "--machine", instance.machine["id"], "--provider", "acp-loop-fixture", "--model", "fixture",
        "--prompt", "LOOP_FIXTURE_START")
    parent_id = parent.get("thread", parent)["id"]
    ctx = {"BB_THREAD_ID": parent_id}
    report["milestone"] = "revision-parent-launched"
    histories = []
    try:
        until(lambda: (root / "submission.json").exists(), timeout)
        submission = json.loads((root / "submission.json").read_text())
        first = submission["workflowId"]
        until(lambda: next((e for e in _events(instance) if e["action"] == "accepted-revision"), None), timeout)
        # Explicit control, visibly distinguished from BB's genuine completion.
        early_notice = f"LOOP_FIXTURE_INJECTED_NOTICE [BB workflow finished {first}]"
        summary["controls"].append("early duplicate while accepted response is held")
        bb("thread", "tell", parent_id, early_notice, context=ctx)
        try:
            until(lambda: next((e for e in _events(instance) if e["action"] == "parent-report" and e.get("injected")), None), timeout)
            check("earlyNoticeDoesNotDispatch", len(bb("workflows", "list", "--limit", "50", context=ctx)) == 1)
        finally:
            hold.unlink(missing_ok=True)
        report["milestone"] = "accepted-response-released"
        if delivery == "lost":
            genuine_first = until(lambda: next((e for e in _events(instance) if e["action"] == "parent-report"
                and e["notification"] == first and not e.get("injected")), None), timeout)
            reports_before_active = sum(e["action"] == "parent-report" and e.get("injected") for e in _events(instance))
            summary["controls"].append("duplicate of genuine completion while successor is active")
            bb("thread", "tell", parent_id, "LOOP_FIXTURE_INJECTED_NOTICE " + genuine_first["notice"], context=ctx)
            until(lambda: sum(e["action"] == "parent-report" and e.get("injected") for e in _events(instance)) > reports_before_active, timeout)
            active_runs = bb("workflows", "list", "--limit", "50", context=ctx)
            check("activeDuplicateKeepsOneSuccessor", sum(run.get("resumedFromRunId") == first for run in active_runs) == 1)
            revise_hold.unlink(missing_ok=True)
        if scope == "beyond":
            decision = until(lambda: next((e for e in _events(instance) if e["action"] == "parent-report"
                and e.get("decision") and not e["decision"].get("answer")), None), timeout)
            check("scopeNeedsOwner", not decision["checkoutReleased"])
            before_decision_duplicate = len(bb("workflows", "list", "--limit", "50", context=ctx))
            injected_before = sum(e["action"] == "parent-report" and e.get("injected") for e in _events(instance))
            summary["controls"].append("duplicate of unanswered scope decision completion")
            bb("thread", "tell", parent_id, "LOOP_FIXTURE_INJECTED_NOTICE " + decision["notice"], context=ctx)
            until(lambda: sum(e["action"] == "parent-report" and e.get("injected") for e in _events(instance)) > injected_before, timeout)
            replayed_decision = [e for e in _events(instance) if e["action"] == "parent-report" and e.get("injected")][-1]
            check("scopeDecisionReplayStable", replayed_decision.get("decision", {}).get("id") == decision["decision"]["id"]
                and not replayed_decision["decision"].get("answer")
                and len(bb("workflows", "list", "--limit", "50", context=ctx)) == before_decision_duplicate)
            events = _events(instance)
            check("beyondNotAppliedBeforeAnswer", len([e for e in events if e["action"] == "cleared" and e["stage"] == "Apply"]) == 1)
            check("beyondNotArchivedBeforeAnswer", not any(e["action"] == "native-invocation" for e in events))
            summary["controls"].append("one owner scope answer")
            bb("thread", "tell", parent_id, "LOOP_FIXTURE_SCOPE_REPLY", context=ctx)
        denied_open = until(lambda: next((event for event in _events(instance)
            if event["action"] == "opened-before-correction-denied"), None), timeout)
        before_correction = _handoff_record(instance, submission["handoff"])
        correction_call = before_correction.get("clearance", {}).get("call")
        check("missingDigestGrantsNoSkillAuthority", unopened_verify_artifact(
            before_correction, denied_open["thread"], denied_open["runId"]))
        report["milestone"] = "missing-opened-digest-denied"
        opened_hold.unlink(missing_ok=True)
        def archived():
            return next((e for e in _events(instance) if e["action"] == "parent-report"
                and e.get("disposition") == "confirmed-archive"), None)
        final = until(archived, timeout)
        report["milestone"] = "revision-archive-confirmed"
        # Replay an old genuine notice after closeout as a separately tagged control.
        genuine = next(e for e in _events(instance) if e["action"] == "parent-report" and not e.get("injected"))
        count = len([e for e in _events(instance) if e["action"] == "parent-report"])
        runs_before_duplicate = len(bb("workflows", "list", "--limit", "50", context=ctx))
        summary["controls"].append("duplicate of genuine completion after closeout")
        bb("thread", "tell", parent_id, "LOOP_FIXTURE_INJECTED_NOTICE " + genuine["notice"], context=ctx)
        until(lambda: len([e for e in _events(instance) if e["action"] == "parent-report"]) > count, timeout)
        bb("thread", "wait", parent_id, "--status", "idle", "--timeout", "30s", context=ctx)
        runs = bb("workflows", "list", "--limit", "50", context=ctx)
        summary["stockCallsByRun"] = []
        ordered_runs = sorted(runs, key=lambda row: row["createdAt"])
        steps = []
        verify_artifact = None
        for run in ordered_runs:
            rows = instance.history(run["id"], ctx)
            histories.extend(rows)
            steps.append(rows[0]["args"].get("entry"))
            verify_call = next((row for row in rows if row.get("type") == "call" and row.get("phase") == "Verify"), None)
            if verify_call:
                verify_artifact = (rows[0], verify_call)
            summary["stockCallsByRun"].append([[row["phase"], row["status"]] for row in rows if row.get("type") == "call"])
        # The refused retry of the lost call has no write grant. An owner answer starts an ordinary resume.
        expected = [["Review", "Apply"]]
        if delivery == "lost":
            expected[0].append("Apply")
            expected.append([])
        expected[-1].extend(["Revise", "Review"])
        if scope == "beyond":
            expected.append(["Revise", "Review"])
        expected[-1].extend(["Apply", "Verify", "Archive"])
        check("revisionContinuesWithoutPerPhaseRuns",
            [[phase for phase, status in calls] for calls in summary["stockCallsByRun"]] == expected
            and steps == ["review"] + ["revise"] * (len(expected) - 1))
        summary["orderedSteps"] = steps
        check("allStockRunsSettled", all(run["status"] in ("succeeded", "failed", "cancelled") for run in runs))
        events = _events(instance)
        record = _handoff_record(instance, submission["handoff"])
        check("verifyAcceptanceArtifact", verify_artifact is not None)
        verify_run, verify_call = verify_artifact
        missing_open = [event for event in events if event["action"] == "opened-missing-digest"]
        corrected_open = [event for event in events if event["action"] == "opened-corrected"]
        check("sameCallSkillOpeningCorrection", len(missing_open) == len(corrected_open) == 1
            and missing_open[0]["thread"] == corrected_open[0]["thread"] == verify_call["childThreadId"]
            and missing_open[0]["runId"] == corrected_open[0]["runId"] == verify_run["id"]
            and correction_call == verify_call["id"] and events.index(missing_open[0]) < events.index(denied_open) < events.index(corrected_open[0]))
        summary["skillOpeningCorrections"] = len(corrected_open)
        for name, passed in compact_verify_artifact(record, verify_run, verify_call, final["outcome"]).items():
            check(name, passed)
        compact = [event for event in events if event["action"] == "compact-result-submitted"]
        calls = [row for row in histories if row.get("type") == "call" and row["phase"] != "Archive"]
        submitted = [call for call in calls if call["status"] == "succeeded"]
        check("compactResultsWithoutRenderedText", len(compact) == len(submitted) == len(calls) - int(delivery == "lost")
            and all(event["thread"] == call["childThreadId"] and event["value"] == call["result"]
                and event["rendered"] is False
                and not any(render["action"] == "text-rendered" and render["thread"] == event["thread"] for render in events)
                for event, call in zip(compact, submitted)))
        if delivery == "lost":
            check("lostReplyAndRefusedRetry", calls[1]["status"] == "failed" and calls[1].get("result") is None
                and calls[2]["result"]["receipt"] == "unrecorded" and calls[2]["result"]["kind"] == "blocked")
        else:
            check("deliveredRevisionReceipt", calls[1]["result"]["reroute"] == "revise")
        summary["verifyReceipt"] = verify_call["result"]
        summary["acceptedVerifyChecks"] = record["checks"]
        summary["compactSubmissionCount"] = len(compact)
        accepted = [e for e in events if e["action"] == "accepted-revision"]
        dropped = [e for e in events if e["action"] == "response-dropped-before-stock"]
        check("acceptedRevisionOnce", len(accepted) == 1 and accepted[0].get("reroute") == "revise")
        check("responseLossAfterAcceptance", len(dropped) == (1 if delivery == "lost" else 0)
            and (not dropped or events.index(accepted[0]) < events.index(dropped[0])))
        check("retryHasNoWriteClearance", sum(e["action"] == "revision-retry-denied" for e in events) == (1 if delivery == "lost" else 0)
            and sum(e["action"] == "cleared" and e["stage"] == "Apply" for e in events) == 2)
        successors = {}
        for run in runs:
            if run.get("resumedFromRunId"):
                successors.setdefault(run["resumedFromRunId"], []).append(run["id"])
        check("oneSuccessorPerCompletedRun", ordered_runs[0]["id"] == first and successors == {
            prior["id"]: [child["id"]] for prior, child in zip(ordered_runs, ordered_runs[1:])})
        check("oldNoticeDoesNotDispatch", len(runs) == runs_before_duplicate)
        reviews = [e for e in events if e["action"] == "scope-reviewed"]
        revise = next(e for e in events if e["action"] == "plan-revised")
        independent = [e for e in reviews if events.index(e) > events.index(revise) and e["thread"] != revise["thread"]]
        check("independentScopeReview", bool(independent))
        check("scopeClassified", any(e["scope"] == ("beyond-scope" if scope == "beyond" else "within-scope") for e in independent))
        expected_phases = ["Review", "Apply", "Revise", "Review", *(["Revise", "Review"] if scope == "beyond" else []), "Apply", "Verify", "Archive"]
        check("orderedWriteClearances", [e["stage"] for e in events if e["action"] == "cleared"] == expected_phases)
        if scope == "beyond":
            answer_at = next(index for index, event in enumerate(events) if event["action"] == "owner-decision-answered")
            subsequent = events[answer_at + 1:]
            revised_again = next(e for e in subsequent if e["action"] == "plan-revised")
            reviewed_again = next(e for e in subsequent if e["action"] == "scope-reviewed")
            check("independentReviewAfterOwnerAnswer", revised_again["thread"] != reviewed_again["thread"]
                and subsequent.index(revised_again) < subsequent.index(reviewed_again)
                and reviewed_again["scope"] == "within-scope")
        check("closeoutFromAdvanceReceipt", any(e["action"] == "advance-receipt" and e["notification"] == final["notification"]
            and e["receipt"].get("disposition") == "confirmed-archive" and e["receipt"].get("checkoutReleased") is True for e in events))
        answers = sum(e["action"] == "owner-decision-answered" for e in events)
        check("ownerAnswerCount", answers == (1 if scope == "beyond" else 0))
        summary["outputs"] = greeting_outputs(instance.checkout)
        check("bothGreetingModes", True)
        check("nativeArchiveOnce", sum(e["action"] == "native-invocation" for e in events) == 1)
        archive = Path(final["outcome"]["archive"])
        check("archivedArtifacts", not (instance.checkout / "openspec/changes/show-greeting").exists()
            and all((archive / name).is_file() for name in (".openspec.yaml", "proposal.md", "design.md", "tasks.md", "specs/greeting/spec.md")))
        canonical = (instance.checkout / "openspec/specs/greeting/spec.md").read_text()
        check("canonicalContractsPreserved", "### Requirement: Plain greeting" in canonical and "### Requirement: JSON greeting" in canonical)
        check("checkoutReleased", final["checkoutReleased"] is True)
        summary.update(stockRunCount=len(runs), successorCounts=sorted(map(len, successors.values())), ownerAnswers=answers,
            acceptedRevisions=len(accepted), droppedResponses=len(dropped),
            phases=[e["stage"] for e in events if e["action"] == "cleared"])
        report["status"] = "passed"
    finally:
        hold.unlink(missing_ok=True)
        revise_hold.unlink(missing_ok=True)
        opened_hold.unlink(missing_ok=True)
        observed = fixture_events(root)
        summary.update(acceptedRevisions=sum(e["action"] == "accepted-revision" for e in observed),
            droppedResponses=sum(e["action"] == "response-dropped-before-stock" for e in observed),
            revisionRetriesDenied=sum(e["action"] == "revision-retry-denied" for e in observed),
            nativeArchiveInvocations=sum(e["action"] == "native-invocation" for e in observed),
            phases=[e["stage"] for e in observed if e["action"] == "cleared"],
            scopeReviews=[e["scope"] for e in observed if e["action"] == "scope-reviewed"],
            reportCount=sum(e["action"] == "parent-report" for e in observed),
            advanceReceiptCount=sum(e["action"] == "advance-receipt" for e in observed))
        # Inspect actual BB input/approval records, allowing only the declared
        # notice controls (one additional decision replay for beyond scope). An owner answer remains an intervention and is counted.
        try:
            from bb_live_probe import classify_interventions, _notice
            children = {row["childThreadId"] for row in histories if row.get("childThreadId")}
            if not children:
                runs = bb("workflows", "list", "--limit", "50", context=ctx)
                for run in runs:
                    histories.extend(instance.history(run["id"], ctx))
                children = {row["childThreadId"] for row in histories if row.get("childThreadId")}
            evidence = {"parent": instance.thread_events(parent_id)}
            evidence.update({f"child-{i}": instance.thread_events(child) for i, child in enumerate(sorted(children))})
            genuine_notices = sum(_notice(row) for row in evidence["parent"])
            excluded, owner_inputs = 0, 0
            for role, rows in evidence.items():
                filtered = []
                for row in rows:
                    if role == "parent" and row.get("type") == "client/turn/requested" and "LOOP_FIXTURE_INJECTED_NOTICE" in json.dumps(row.get("data", {})):
                        excluded += 1
                    elif role == "parent" and row.get("type") == "client/turn/requested" and any(
                        part.get("text") == "LOOP_FIXTURE_SCOPE_REPLY" for part in row.get("data", {}).get("input", [])):
                        owner_inputs += 1
                    else:
                        filtered.append(row)
                evidence[role] = filtered
            attribution = classify_interventions(evidence)
            complete = bool(children) and all(any(e.get("type") == "client/turn/requested" for e in rows)
                and any(e.get("type") == "turn/completed" for e in rows) for rows in evidence.values())
            count = attribution["count"] + owner_inputs if complete and isinstance(attribution["count"], int) else "unknown"
            summary.update(interventions=attribution, interventionCount=count,
                interventionEvidence="complete" if complete else "incomplete", injectedNoticeInputs=excluded,
                scriptedOwnerAnswerInputs=owner_inputs, genuineCompletionNotices=genuine_notices,
                parentTurns=sum(e.get("type") == "turn/started" for e in evidence["parent"]))
            if report["status"] == "passed":
                check("genuineCompletionNotice", genuine_notices > 0)
                check("noUnplannedInterventions", complete and attribution["count"] == 0
                    and owner_inputs == (1 if scope == "beyond" else 0) and excluded == len(summary["controls"]) - owner_inputs)
        except Exception:
            if report["status"] == "passed":
                report["status"] = "failed"
                raise
