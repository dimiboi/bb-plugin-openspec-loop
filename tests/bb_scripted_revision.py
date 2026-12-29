"""Real BB accepted Apply response-loss regressions on the portable greeting repo."""
import json
from pathlib import Path

from bb_test_instance import NODE, REPO
from bb_scripted_delivery import ScriptedDelivery, remaining, verify_delivery
from bb_trial_evidence import failed_turn_proof, phase_observation
from bb_trial import fixture_events, greeting_outputs, require


def configure_revision_fixture(instance, scope="within", delivery="lost", cli_mode="json", notices="concurrent"):
    """Configure workers only; callers own parent launch and notice injection.

    ``single`` notices never hold the response or inject driver controls, so this
    entry point is also usable by a native parent. The fault is after Loop
    saves the phase outcome, before the Loop worker finishes its ACP turn.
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


def saved_acceptance(record, run):
    """Correlate the saved outcome to this execution and its verified attachment."""
    if record.get("id") != run.get("handoffId"):
        return None
    identity = dict(run=run["runId"], attempt=run["attempt"], phase=run["phase"],
                    call=run["callId"], child=run["workerId"])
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
    record, = [r for r in instance.loop_records(instance.trial_parent) if r["id"] == handoff]
    return record


def _events(instance):
    events = fixture_events(instance.root)
    if any(e.get("action") == "error" for e in events):
        raise AssertionError("Scripted revision worker failed")
    return events


def wait_for_apply(driver, first):
    return driver.wait("apply-acceptance", lambda events: next(
        (e for e in events if e["action"] == "accepted-revision"), None), first)


def wait_for_revise_clearance(driver, predecessor):
    return driver.wait("revise-clearance", lambda _: driver.revise_clearances.get(predecessor), predecessor)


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
    revise_hold = root / "hold-first-revise"
    driver = None
    events = []
    try:
        hold.touch()
        revise_hold.touch()
        driver = ScriptedDelivery(instance, report, timeout, fixture_events)
        parent = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
            "--machine", instance.machine["id"], "--provider", "acp-loop-fixture", "--model", "fixture",
            "--prompt", "LOOP_FIXTURE_START", timeout=remaining(driver.deadline))
        parent_id = parent.get("thread", parent)["id"]
        ctx = {"BB_THREAD_ID": parent_id}
        report["milestone"] = "revision-parent-launched"
        driver.parent = parent_id
        instance.trial_parent = parent_id
        driver.wait("submission", lambda events: driver.handoff)
        submission = json.loads((root / "submission.json").read_text())
        first = submission["runId"]
        def list_runs():
            return instance.loop_attempts(parent_id, submission["handoff"])

        def replay_notice(label, notice, wait, run):
            summary["controls"].append(label)
            return driver.replay(wait, notice, run)

        def answer_decision(label, completion, run_id, run_count):
            decision = completion.get("decision", {})
            check(label + "NeedsOwner", completion["runId"] == run_id and not completion["checkoutReleased"]
                and decision.get("kind") == "scope" and decision.get("planRevision") is True
                and not decision.get("answer") and len(list_runs()) == run_count)
            check(label + "HoldsApplyAndArchive", sum(e["action"] == "cleared" and e["stage"] == "Apply"
                for e in _events(instance)) == 1 and not any(e["action"] == "native-invocation" for e in _events(instance)))
            replayed = replay_notice("duplicate of unanswered " + label + " completion", completion["notice"], "decision-replay", run_id)
            check(label + "ReplayStable", replayed.get("decision") == decision and len(list_runs()) == run_count)
            summary["controls"].append("owner answer and resume for " + label)
            target = dict(handoff=submission["handoff"], runId=run_id,
                          attempt=completion["attempt"], decision=decision["id"])
            driver.arm()
            driver.wait_name = "owner-resume"
            bb("thread", "tell", parent_id, "LOOP_FIXTURE_SCOPE_REPLY " + json.dumps(target, separators=(",", ":")),
               context=ctx, timeout=remaining(driver.deadline))
            return decision["id"]

        accepted = wait_for_apply(driver, first)
        apply_runs = [run for run in list_runs() if run.get("predecessor") == first]
        check("oneInitialApplySuccessor", len(apply_runs) == 1)
        initial_apply = apply_runs[0]["runId"]
        check("acceptedInitialApply", accepted["runId"] == initial_apply)
        replay_notice("early duplicate while accepted response is held",
                      f"OpenSpec Loop Apply run {initial_apply} ended (completed).", "early-replay", initial_apply)
        check("earlyNoticeDoesNotDispatch", len(list_runs()) == 2)
        driver.arm()
        hold.unlink(missing_ok=True)
        report["milestone"] = "accepted-response-released"
        initial_completion = driver.completion("apply-completion", initial_apply)
        first_decision = answer_decision("initialRevision", initial_completion, initial_apply, 2)
        wait_for_revise_clearance(driver, initial_apply)
        replay_notice("duplicate of genuine completion while successor is active", initial_completion["notice"], "active-replay", initial_apply)
        active_runs = list_runs()
        check("activeDuplicateKeepsOneSuccessor", len(active_runs) == 3
            and sum(run.get("predecessor") == initial_apply for run in active_runs) == 1)
        driver.arm()
        revise_hold.unlink(missing_ok=True)
        decision_ids = [first_decision]
        if scope == "beyond":
            beyond_review = driver.wait("scope-review", lambda events: next((e for e in events
                if e["action"] == "scope-reviewed" and e["destination"] == "escalate"), None))
            review_run = beyond_review["runId"]
            decision_ids.append(answer_decision("beyondScope", driver.completion("review-completion", review_run), review_run, 4))
            check("distinctPlanDecisions", len(set(decision_ids)) == 2)
        final = driver.completion("archive-release")
        report["milestone"] = "revision-archive-confirmed"
        # Replay an old genuine notice after closeout as a separately tagged control.
        genuine = next(e for e in _events(instance) if e["action"] == "parent-report" and not e.get("injected"))
        driver.wait_name = "closed-replay"
        runs_before_duplicate = len(list_runs())
        replay_notice("duplicate of genuine completion after closeout", genuine["notice"], "closed-replay", genuine["notification"])
        driver.wait_name, driver.run = "parent-idle", final["notification"]
        bb("thread", "wait", parent_id, "--status", "idle", "--timeout", "30s", context=ctx)
        driver.wait_name = "assertions"
        runs = list_runs()
        summary["executionsByPhase"] = []
        ordered_runs = runs
        expected_phases = ["Review", "Apply", "Revise", "Review",
                           *(["Revise", "Review"] if scope == "beyond" else []), "Apply", "Verify", "Archive"]
        destinations = ["next", "escalate", "next", *(["escalate", "next"] if scope == "beyond" else []),
                        "next", "next", "next", None]
        check("expectedArchiveRun", ordered_runs[-1]["runId"] == final["notification"]
              and final["handoff"] == submission["handoff"])
        record = _handoff_record(instance, submission["handoff"])
        check("oneRunPerExpectedPhase", len(ordered_runs) == len(expected_phases))
        worker_events = {}
        for index, (run, stage, destination) in enumerate(zip(ordered_runs, expected_phases, destinations)):
            lost = stage == "Apply" and index == 1 and delivery == "lost"
            status = "failed" if lost else "completed"
            check(f"execution{stage}StateAt{index}", run["phase"] == stage and run["state"] == status)
            worker = run["workerId"]
            worker_events[worker] = instance.thread_events(worker)
            _, end = phase_observation(instance, run, events=worker_events[worker])
            summary["executionsByPhase"].append([stage, status])
            if lost:
                proof = failed_turn_proof(run, worker_events[worker], end,
                                          "Controlled response loss after Loop acceptance")
                summary["lostResponseAttribution"] = proof
                check("exactFailedApplyAttribution", all(proof.values()))
            if stage == "Revise":
                answers_for_run = decision_ids[:1] if index == 2 else decision_ids
                check(f"ownerAnswerDeliveredAt{index}",
                      [answer["id"] for answer in run["answers"]] == answers_for_run)
            acceptance = saved_acceptance(record, run)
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
        dropped = [e for e in events if e["action"] == "response-dropped-after-acceptance"]
        check("acceptedRevisionOnce", len(accepted) == 1 and accepted[0]["destination"] == "escalate")
        check("responseLossAfterAcceptance", len(dropped) == int(delivery == "lost")
            and (not dropped or (accepted[0]["thread"] == dropped[0]["thread"]
                and events.index(accepted[0]) < events.index(dropped[0]))))
        check("exactlyTwoApplyWriteGrants", sum(e["action"] == "cleared" and e["stage"] == "Apply" for e in events) == 2)
        successors = {}
        for run in runs:
            if run.get("predecessor"):
                successors.setdefault(run["predecessor"], []).append(run["runId"])
        check("oneSuccessorPerCompletedRun", ordered_runs[0]["runId"] == first and successors == {
            prior["runId"]: [child["runId"]] for prior, child in zip(ordered_runs, ordered_runs[1:])})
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
        summary.update(executionCount=len(runs), successorCounts=sorted(map(len, successors.values())), ownerAnswers=len(answers),
            acceptedRevisions=len(accepted), droppedResponses=len(dropped),
            phases=[e["stage"] for e in events if e["action"] == "cleared"])
        # Count each explicit answer/resume turn as an intervention, separately from
        # BB completion notices and the declared duplicate notice controls.
        from bb_live_probe import classify_interventions
        children = set(worker_events)
        check("uniqueAttemptsCallsAndWorkers", all(len({r[key] for r in runs}) == len(runs)
              for key in ("attempt", "callId", "workerId")))
        evidence = {"parent": instance.thread_events(parent_id)}
        evidence.update({f"child-{i}": worker_events[child] for i, child in enumerate(sorted(children))})
        from bb_scripted_delivery import fixture_notice, fixture_notice_ids
        genuine = evidence["parent"]
        counts = report["deliveryCounts"] = verify_delivery(events, genuine, parent_id, submission, runs,
                                                             decisions=expected_decisions,
                                                             concurrent={run["runId"] for run in runs})
        genuine_notices = counts["acceptedNotices"]
        check("genuineCompletionNotices", genuine_notices == len(runs))
        excluded, owner_inputs = 0, 0
        for role, rows in evidence.items():
            kept = []
            for row in rows:
                data = row.get("data", {})
                control = None
                if role == "parent" and row.get("type") == "client/turn/requested" and not fixture_notice(row):
                    texts = [part.get("text", "") for part in data.get("input", [])
                             if part.get("type") == "text"]
                    if any(text.startswith("LOOP_FIXTURE_INJECTED_NOTICE ") for text in texts):
                        control = "replay"
                    if any(text.startswith("LOOP_FIXTURE_SCOPE_REPLY ") for text in texts):
                        control = "answer"
                if not control:
                    kept.append(row)
                    continue
                request = data.get("requestId")
                check("controlInputAccepted", bool(request) and len([
                    e for e in rows if e.get("type") == "turn/input/accepted" and e["seq"] > row["seq"]
                    and e.get("data", {}).get("clientRequestId") == request]) == 1)
                excluded += control == "replay"
                owner_inputs += control == "answer"
            evidence[role] = kept
        attribution = classify_interventions(evidence, notice_ids=fixture_notice_ids(genuine, [run["runId"] for run in runs]))
        complete = bool(children) and all(any(e.get("type") == "client/turn/requested" for e in rows)
            and any(e.get("type") == "turn/completed" for e in rows) for rows in evidence.values())
        count = attribution["count"] + owner_inputs if complete and isinstance(attribution["count"], int) else "unknown"
        summary.update(interventions=attribution, interventionCount=count,
            interventionEvidence="complete" if complete else "incomplete", injectedNoticeInputs=excluded,
            scriptedOwnerAnswerInputs=owner_inputs, genuineCompletionNotices=genuine_notices,
            parentTurns=sum(e.get("type") == "turn/started" for e in evidence["parent"]))
        check("injectedBatchesOnly", counts["injectedReports"] == excluded and counts["injectedAdvances"] == 2 * excluded)
        counts.update(interventionCount=count, workerTurns=sum(e["type"] == "turn/completed"
                      for rows in worker_events.values() for e in rows))
        summary["parentWakeUps"] = counts["parentWakeUps"]
        check("noUnplannedInterventions", complete and attribution["count"] == 0
            and owner_inputs == expected_decisions and excluded == len(summary["controls"]) - owner_inputs)
        report["status"] = "passed"
    except Exception as error:
        if driver is not None:
            driver.freeze(error)
        raise
    finally:
        hold.unlink(missing_ok=True)
        revise_hold.unlink(missing_ok=True)
        observed = driver.events if driver is not None and "delivery" in report else events
        summary.update(acceptedRevisions=sum(e["action"] == "accepted-revision" for e in observed),
            droppedResponses=sum(e["action"] == "response-dropped-after-acceptance" for e in observed),
            revisionRetriesDenied=sum(e["action"] == "revision-retry-denied" for e in observed),
            nativeArchiveInvocations=sum(e["action"] == "native-invocation" for e in observed),
            phases=[e["stage"] for e in observed if e["action"] == "cleared"],
            scopeReviews=[e["scope"] for e in observed if e["action"] == "scope-reviewed"],
            reportCount=sum(e["action"] == "parent-report" for e in observed),
            advanceReceiptCount=sum(e["action"] == "advance-receipt" for e in observed))
        if "delivery" in report:
            # Progress after releasing holds is outside the failed wait.
            summary["interventionEvidence"] = "incomplete"
