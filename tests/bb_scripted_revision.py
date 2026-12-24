"""Real BB accepted Apply response-loss regressions on the portable greeting repo."""
import json
from pathlib import Path
import sqlite3

from bb_test_instance import NODE, REPO, until
from bb_trial import fixture_events, greeting_outputs, require


def configure_revision_fixture(instance, scope="within", delivery="lost", cli_mode="json", notices="concurrent"):
    """Configure workers only; callers own parent launch and notice injection.

    ``single`` notices never hold the response or inject driver controls, so this
    entry point is also usable by a native parent. The fault is after Loop
    saves the phase outcome, before the stock worker finishes its ACP turn.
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


def saved_acceptance(record, run, call):
    """Correlate Loop's saved outcome to the exact live call in its stock run."""
    args = run.get("args", {})
    if record.get("id") != args.get("handoff") or call.get("source") != "live" or call.get("runId") != run["id"]:
        return None
    identity = dict(run=run["id"], attempt=args["attempt"], phase=call["phase"],
                    call=call["id"], child=call["childThreadId"])
    matches = [entry for entry in record.get("acceptances", []) if not entry.get("superseded")
               and all(entry.get(key) == value for key, value in identity.items())]
    return matches[0] if len(matches) == 1 else None


def saved_verify_checks(record, acceptance, outcome):
    if not acceptance or acceptance["phase"] != "Verify":
        return False
    result = acceptance["result"]
    expected = json.loads((REPO / "tests/fixtures/greeting-verify-checks.json").read_text())
    evidence = record.get("evidence", {}).get("Verify", {})
    return (result.get("destination") == "next" and result.get("checks") == expected
        and evidence.get("result") == result
        and evidence.get("attempt") == acceptance["attempt"]
        and evidence.get("acceptanceId", evidence.get("call")) == acceptance.get("acceptanceId", acceptance["call"])
        and record.get("checks") == expected and outcome.get("checks") == expected)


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
    revise_hold.touch()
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
        def list_runs():
            return bb("workflows", "list", "--limit", "50", context=ctx)

        def completion_report(run_id):
            return until(lambda: next((event for event in reversed(_events(instance))
                if event["action"] == "parent-report" and event["notification"] == run_id
                and not event["injected"]), None), timeout)

        def replay_notice(label, notice):
            reports = sum(e["action"] == "parent-report" for e in _events(instance))
            summary["controls"].append(label)
            bb("thread", "tell", parent_id, "LOOP_FIXTURE_INJECTED_NOTICE " + notice, context=ctx)
            return until(lambda: next((event for event in
                [e for e in _events(instance) if e["action"] == "parent-report"][reports:]
                if event["injected"] and event["notice"] == notice), None), timeout)

        def answer_decision(label, completion, run_id, run_count):
            decision = completion.get("decision", {})
            check(label + "NeedsOwner", completion["workflowId"] == run_id and not completion["checkoutReleased"]
                and decision.get("kind") == "scope" and decision.get("planRevision") is True
                and not decision.get("answer") and len(list_runs()) == run_count)
            check(label + "HoldsApplyAndArchive", sum(e["action"] == "cleared" and e["stage"] == "Apply"
                for e in _events(instance)) == 1 and not any(e["action"] == "native-invocation" for e in _events(instance)))
            replayed = replay_notice("duplicate of unanswered " + label + " completion", completion["notice"])
            check(label + "ReplayStable", replayed.get("decision") == decision and len(list_runs()) == run_count)
            summary["controls"].append("owner answer and resume for " + label)
            bb("thread", "tell", parent_id, "LOOP_FIXTURE_SCOPE_REPLY", context=ctx)
            return decision["id"]

        accepted = until(lambda: next((e for e in _events(instance) if e["action"] == "accepted-revision"), None), timeout)
        apply_runs = [run for run in list_runs() if run.get("resumedFromRunId") == first]
        check("oneInitialApplySuccessor", len(apply_runs) == 1)
        initial_apply = apply_runs[0]["id"]
        check("acceptedInitialApply", accepted["runId"] == initial_apply)
        try:
            replay_notice("early duplicate while accepted response is held", f"[BB workflow finished {initial_apply}]")
            check("earlyNoticeDoesNotDispatch", len(list_runs()) == 2)
        finally:
            hold.unlink(missing_ok=True)
        report["milestone"] = "accepted-response-released"
        initial_completion = completion_report(initial_apply)
        first_decision = answer_decision("initialRevision", initial_completion, initial_apply, 2)
        until(lambda: any(e["action"] == "cleared" and e["stage"] == "Revise" for e in _events(instance)), timeout)
        replay_notice("duplicate of genuine completion while successor is active", initial_completion["notice"])
        active_runs = list_runs()
        check("activeDuplicateKeepsOneSuccessor", len(active_runs) == 3
            and sum(run.get("resumedFromRunId") == initial_apply for run in active_runs) == 1)
        revise_hold.unlink(missing_ok=True)
        decision_ids = [first_decision]
        if scope == "beyond":
            beyond_review = until(lambda: next((e for e in _events(instance)
                if e["action"] == "scope-reviewed" and e["destination"] == "escalate"), None), timeout)
            review_run = beyond_review["runId"]
            decision_ids.append(answer_decision("beyondScope", completion_report(review_run), review_run, 4))
            check("distinctPlanDecisions", len(set(decision_ids)) == 2)
        def archived():
            return next((e for e in _events(instance) if e["action"] == "parent-report"
                and e.get("disposition") == "confirmed-archive"), None)
        final = until(archived, timeout)
        report["milestone"] = "revision-archive-confirmed"
        # Replay an old genuine notice after closeout as a separately tagged control.
        genuine = next(e for e in _events(instance) if e["action"] == "parent-report" and not e.get("injected"))
        runs_before_duplicate = len(list_runs())
        replay_notice("duplicate of genuine completion after closeout", genuine["notice"])
        bb("thread", "wait", parent_id, "--status", "idle", "--timeout", "30s", context=ctx)
        runs = list_runs()
        summary["stockCallsByRun"] = []
        ordered_runs = sorted(runs, key=lambda row: row["createdAt"])
        expected_phases = ["Review", "Apply", "Revise", "Review",
                           *(["Revise", "Review"] if scope == "beyond" else []), "Apply", "Verify", "Archive"]
        destinations = ["next", "escalate", "next", *(["escalate", "next"] if scope == "beyond" else []),
                        "next", "next", "next", None]
        record = _handoff_record(instance, submission["handoff"])
        check("oneRunPerExpectedPhase", len(ordered_runs) == len(expected_phases))
        for index, (run, stage, destination) in enumerate(zip(ordered_runs, expected_phases, destinations)):
            rows = instance.history(run["id"], ctx)
            histories.extend(rows)
            stock_run = rows[0]
            calls = [row for row in rows if row.get("type") == "call"]
            summary["stockCallsByRun"].append([[call["phase"], call["status"]] for call in calls])
            check(f"oneLive{stage}CallAt{index}", stock_run["args"]["entry"] == stage.lower()
                and [(call["phase"], call["source"]) for call in calls] == [(stage, "live")]
                and calls[0].get("repairAttempts", 0) == 0)
            call = calls[0]
            lost = stage == "Apply" and index == 1 and delivery == "lost"
            status = "failed" if lost else "succeeded"
            check(f"stock{stage}StatusAt{index}", run["status"] == call["status"] == status
                and (not lost or call.get("result") is None))
            if stage == "Revise":
                answers_for_run = decision_ids[:1] if index == 2 else decision_ids
                check(f"ownerAnswerDeliveredAt{index}", stock_run["args"]["revisionId"] == answers_for_run[-1]
                    and [answer["id"] for answer in stock_run["args"]["answers"]] == answers_for_run)
            acceptance = saved_acceptance(record, stock_run, call)
            if stage == "Archive":
                check("archiveUsesNativeEvidence", acceptance is None)
                continue
            check(f"saved{stage}OutcomeAt{index}", acceptance and acceptance["result"]["destination"] == destination)
            if destination == "escalate":
                decision_id = decision_ids[0 if index == 1 else 1]
                check(f"saved{stage}DecisionAt{index}", acceptance["revision"]["id"] == decision_id
                    and acceptance["requested"]["planRevision"] is True)
            if stage == "Verify":
                check("allAcceptedVerifyChecksPreserved", saved_verify_checks(record, acceptance, final["outcome"]))
        events = _events(instance)
        summary["orderedSteps"] = [phase.lower() for phase in expected_phases]
        summary["acceptedVerifyChecks"] = record["checks"]
        summary["savedDestinationsByRun"] = destinations
        accepted = [e for e in events if e["action"] == "accepted-revision"]
        dropped = [e for e in events if e["action"] == "response-dropped-before-stock"]
        check("acceptedRevisionOnce", len(accepted) == 1 and accepted[0]["destination"] == "escalate")
        check("responseLossAfterAcceptance", len(dropped) == int(delivery == "lost")
            and (not dropped or (accepted[0]["thread"] == dropped[0]["thread"]
                and events.index(accepted[0]) < events.index(dropped[0]))))
        check("exactlyTwoApplyWriteGrants", sum(e["action"] == "cleared" and e["stage"] == "Apply" for e in events) == 2)
        successors = {}
        for run in runs:
            if run.get("resumedFromRunId"):
                successors.setdefault(run["resumedFromRunId"], []).append(run["id"])
        check("oneSuccessorPerCompletedRun", ordered_runs[0]["id"] == first and successors == {
            prior["id"]: [child["id"]] for prior, child in zip(ordered_runs, ordered_runs[1:])})
        check("oldNoticeDoesNotDispatch", len(runs) == runs_before_duplicate)
        reviews = [e for e in events if e["action"] == "scope-reviewed"]
        revisions = [e for e in events if e["action"] == "plan-revised"]
        answers = [e for e in events if e["action"] == "owner-decision-answered"]
        check("orderedWriteClearances", [e["stage"] for e in events if e["action"] == "cleared"] == expected_phases)
        check("ownerAnswerSequence", [e["decision"] for e in answers] == decision_ids)
        expected_decisions = 2 if scope == "beyond" else 1
        check("freshReviewAfterEveryAnswer", len(revisions) == len(reviews) - 1 == len(answers) == expected_decisions
            and all(events.index(answer) < events.index(revise) < events.index(review)
                and revise["thread"] != review["thread"]
                for answer, revise, review in zip(answers, revisions, reviews[1:])))
        check("scopeClassified", [e["destination"] for e in reviews] ==
            (["next", "escalate", "next"] if scope == "beyond" else ["next", "next"]))
        check("closeoutFromAdvance", any(e["action"] == "advance-receipt" and e["notification"] == final["notification"]
            and e["receipt"].get("disposition") == "confirmed-archive" and e["receipt"].get("checkoutReleased") is True for e in events))
        summary["outputs"] = greeting_outputs(instance.checkout)
        check("bothGreetingModes", True)
        check("nativeArchiveOnce", sum(e["action"] == "native-invocation" for e in events) == 1)
        archive = Path(final["outcome"]["archive"])
        check("archivedArtifacts", not (instance.checkout / "openspec/changes/show-greeting").exists()
            and all((archive / name).is_file() for name in (".openspec.yaml", "proposal.md", "design.md", "tasks.md", "specs/greeting/spec.md")))
        canonical = (instance.checkout / "openspec/specs/greeting/spec.md").read_text()
        check("canonicalContractsPreserved", "### Requirement: Plain greeting" in canonical and "### Requirement: JSON greeting" in canonical)
        check("checkoutReleased", final["checkoutReleased"] is True)
        summary.update(stockRunCount=len(runs), successorCounts=sorted(map(len, successors.values())), ownerAnswers=len(answers),
            acceptedRevisions=len(accepted), droppedResponses=len(dropped),
            phases=[e["stage"] for e in events if e["action"] == "cleared"])
        report["status"] = "passed"
    finally:
        hold.unlink(missing_ok=True)
        revise_hold.unlink(missing_ok=True)
        observed = fixture_events(root)
        summary.update(acceptedRevisions=sum(e["action"] == "accepted-revision" for e in observed),
            droppedResponses=sum(e["action"] == "response-dropped-before-stock" for e in observed),
            revisionRetriesDenied=sum(e["action"] == "revision-retry-denied" for e in observed),
            nativeArchiveInvocations=sum(e["action"] == "native-invocation" for e in observed),
            phases=[e["stage"] for e in observed if e["action"] == "cleared"],
            scopeReviews=[e["scope"] for e in observed if e["action"] == "scope-reviewed"],
            reportCount=sum(e["action"] == "parent-report" for e in observed),
            advanceReceiptCount=sum(e["action"] == "advance-receipt" for e in observed))
        # Count each explicit answer/resume turn as an intervention, separately from
        # BB completion notices and the declared duplicate notice controls.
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
                check("genuineCompletionNotices", all(any(_notice(row, run["id"]) for row in evidence["parent"]) for run in runs))
                check("noUnplannedInterventions", complete and attribution["count"] == 0
                    and owner_inputs == expected_decisions and excluded == len(summary["controls"]) - owner_inputs)
        except Exception:
            if report["status"] == "passed":
                report["status"] = "failed"
                raise
