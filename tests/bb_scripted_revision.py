"""Real BB accepted Apply response-loss regressions on the portable greeting repo."""
import json
import sqlite3
from pathlib import Path

from bb_test_instance import NODE, REPO, packaged_boundaries
from bb_scripted_delivery import ScriptedDelivery, remaining, safe_counts, scripted_transitions, verify_delivery
from bb_trial_evidence import (failed_turn_proof, interaction_counts, observed_widget, phase_observation,
                               verification_timing)
from bb_trial import REVISIT_VARIANTS, fixture_events, greeting_outputs, require


def configure_revision_fixture(instance, scope="within", delivery="lost", cli_mode="json", notices="concurrent", variant=None, decision=None):
    """Configure workers only; callers own parent launch and notice injection.

    ``single`` notices never hold the response or inject driver controls, so this
    entry point is also usable by a native parent. The fault is after Loop
    saves the phase outcome, before the Loop worker finishes its ACP turn.
    """
    if variant is not None and variant not in REVISIT_VARIANTS:
        raise ValueError("Unsupported revisit variant")
    if scope not in ("within", "beyond") or delivery not in ("lost", "delivered"):
        raise ValueError("Unsupported revision fixture variant")
    if cli_mode not in ("json", "text") or notices not in ("single", "concurrent"):
        raise ValueError("Unsupported revision fixture delivery")
    root, bb = instance.root, instance.bb
    (root / "greeting-control").touch()
    (root / "revision-config.json").write_text(json.dumps(dict(
        scope=scope, delivery=delivery, cliMode=cli_mode, notices=notices, **({"decision": decision} if decision else {}), **({"variant": variant} if variant else {}))))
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


def revisit_plan(variant):
    review, revise, apply = ("Review", "next"), ("Revise", "next"), ("Apply", "next")
    finding, clean = ("Verify", "iterate"), ("Verify", "next")
    archive, request = ("Archive", None), ("Apply", "escalate")
    if variant == "combined":
        return [("Review", "iterate"), revise, review, request, revise, review, apply, finding, apply, clean, archive]
    if variant == "verify":
        return [review, apply, ("Verify", "escalate"), revise, review, apply, clean, archive]
    if variant == "eighth":
        return [review, apply, finding, request, revise, review] + [apply, finding] * 7
    if variant == "unchanged":
        return [review, apply, finding, apply, finding]
    return [review, apply, finding, apply] + ([finding, apply] if variant == "twice" else []) + [clean, archive]


def check_revisit(variant, runs, saved, events, final, check, composer=False):
    """Match what each worker actually received to the journal, including open repair work."""
    inputs = [e for e in events if e["action"] == "revisit-input"]
    check("oneInputPerWorker", [e["runId"] for e in inputs] == [r["runId"] for r in runs if r["phase"] != "Archive"])
    latest, outstanding, repairs = {}, {}, {}
    journal = {a.get("acceptanceId", a["call"]): a for a in saved if a}
    decisions = final.get("decisions", [])
    by_id = {d["id"]: d for d in decisions}
    for index, (run, entry, received) in enumerate(zip(runs, saved, inputs)):
        stage, result = run["phase"], entry["result"]
        key = entry.get("acceptanceId", entry["call"])
        calls = {a.get("acceptanceId", a["call"]): a for a in received["calls"]}
        check(f"receivedAnswersAt{index}", received["thread"] == run["workerId"]
              and [a["id"] for a in received["answers"]] == [a["id"] for a in run["answers"]]
              and all(a["source"] == by_id[a["id"]]["source"] and a["operation"] == "revise"
                      and a["answer"] == by_id[a["id"]]["answer"] for a in received["answers"]))
        if stage in ("Verify", "Apply"):
            required = "Apply" if stage == "Verify" else "Review"
            current = latest[required]
            check(f"fresh{required}At{index}", received["evidence"][required] == current
                  and calls[current]["match"]["full" if stage == "Verify" else "meaning"]
                  and calls[current]["result"] == journal[current]["result"]
                  and journal[current]["result"]["destination"] == "next")
            if stage == "Apply" and received["answers"]:
                original = next(a for a in saved if a["phase"] == "Review" and a["result"]["destination"] == "next")
                previous = original.get("acceptanceId", original["call"])
                check(f"oldReviewIneligibleAt{index}", current != previous and not calls[previous]["match"]["meaning"])
        for checker, prior in outstanding.items():
            if stage not in (checker, "Revise" if checker == "Review" else "Apply"):
                continue
            link = received["rechecks"][checker]
            check(f"exact{checker}FindingAt{index}", link["verdict"] == prior[-1]
                  and link.get("previous", []) == prior[:-1] and link["repairs"] == repairs[checker] and all(
                      all(calls[ref][field] == journal[ref][field]
                          for field in ("run", "attempt", "child", "call", "phase", "result"))
                      for ref in [*prior, *repairs[checker]]))
        if result["destination"] == "escalate":
            decision = by_id[entry["revision"]["id"]]
            source = "human" if composer or variant == "eighth" else "parent"
            successor = runs[index + 1]
            check("exactRevisionSource", decision["run"] == run["runId"] and decision["attempt"] == run["attempt"]
                and decision["call"] == run["callId"] and decision["source"] == source and decision["operation"] == "revise"
                and decision["state"] == "delivered" and decision["delivered"]["run"] == successor["runId"]
                and decision["reserved"]["run"] == successor["runId"] and successor["phase"] == "Revise"
                and inputs[index + 1]["answers"][-1]["fromRequest"] == key
                and all(decision[k] == v for k, v in entry["requested"].items()))
        if stage in ("Review", "Verify"):
            if result.get("findings"):
                outstanding.setdefault(stage, []).append(key)
                repairs.setdefault(stage, [])
            elif result["destination"] == "next":
                outstanding.pop(stage, None)
                repairs.pop(stage, None)
        elif result["destination"] == "next":
            checker = "Review" if stage == "Revise" else "Verify"
            if checker in outstanding:
                repairs[checker].append(key)
        latest[stage] = key

    verifications = [a for a in saved if a and a["phase"] == "Verify"]
    failures = [e for e in events if e["action"] == "assertion-failed"]
    check("failedAfterAllTasksChecked", [e["runId"] for e in failures] ==
          [a["run"] for a in verifications if a["result"]["findings"]] and all(e["allChecked"] for e in failures)
          and all(e["mistaken"] == (variant == "clean") for e in failures))
    for failure, entry in zip(failures, verifications):
        commands = [e for e in events if e["action"] == "verify-command" and e["runId"] == entry["run"]]
        check("promptLocatedFindings", failure["findings"] == entry["result"]["findings"]
            and [f["location"] for f in failure["findings"]] == (["greet.mjs", "tasks.md"] if variant == "verify" else ["greet.mjs"])
            and len(commands) == 1 and commands[0]["status"] == 0 and commands[0]["end"] <= entry["at"])
    fingerprints = [a["fingerprint"] for a in verifications]
    check("verifiedCandidateChanges", len(set(fingerprints)) ==
          (1 if variant in ("clean", "unchanged") else len(fingerprints)))
    check("revisitedCheckedWork", sum(e["action"] == "revisited-completed-task" for e in events) ==
          int(variant in ("combined", "verify", "eighth")))
    if variant in ("unchanged", "eighth"):
        check("boundedVerifyRounds", final["progress"]["Verify"]["rounds"] == len(verifications)
              and verifications[-1]["blocker"]["kind"] == "checker-progress"
              and all(not a.get("blocker") for a in verifications[:-1]))


def run_scripted_revision(instance, report, timeout=180, scope="within", delivery="lost", cli_mode="json", variant=None, decision=None):
    if variant:
        (instance.root / "grant-continuation").touch()
        delivery = "lost" if variant == "combined" else "delivered"
    stopped = variant in ("eighth", "unchanged")
    if decision:
        if variant != "verify" or decision not in ("manual-idle", "manual-active", "idle", "active", "lost", "cancel"):
            raise ValueError("Invalid decision control")
        if decision.startswith("manual-") and not all(callable(getattr(instance, hook, None))
                for hook in ("submit_decision", "observe_widget", "observe_decision_form")):
            raise ValueError("Manual observation requires a consenting tester and browser observer")
    resolutions = int(not decision and variant in ("combined", "verify"))
    expected_decisions = (2 if scope == "beyond" else 1) if not variant else int(bool(decision) or variant == "eighth")
    root, bb = instance.root, instance.bb
    report["scenario"] = "scripted-apply-revision"
    summary = report["revision"] = dict(scope=scope, delivery=delivery, cliMode=cli_mode,
        paidModelCalls=0, interventionCount="unknown", assertions={}, controls=[])
    def check(name, condition):
        summary["assertions"][name] = bool(condition)
        require(report, name, condition)
    configure_revision_fixture(instance, scope, delivery, cli_mode, variant=variant, decision=decision)
    repair_hold = root / "hold-first-repair"
    hold = root / "hold-revision-response"
    revise_hold = root / "hold-first-revise"
    driver = trial = None
    events = []
    try:
        if variant == "combined":
            repair_hold.touch()
        elif not variant:
            hold.touch()
            revise_hold.touch()
        driver = ScriptedDelivery(instance, report, timeout, fixture_events)
        spawn = ("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
                 "--machine", instance.machine["id"], "--provider", "acp-loop-fixture", "--model", "fixture")
        link = ()
        if decision == "active":
            # The owning conversation can itself be a child. Keep its parent out of the delivery.
            outer = bb(*spawn, "--prompt", "Fixture ready", timeout=remaining(driver.deadline))
            outer_id = outer.get("thread", outer)["id"]
            bb("thread", "wait", outer_id, "--status", "idle", "--timeout", "30s", timeout=remaining(driver.deadline))
            link = ("--parent-thread", outer_id, "--parent-notifications", "off")
        parent = bb(*spawn, *link, "--prompt", "LOOP_FIXTURE_START", timeout=remaining(driver.deadline))
        parent_id = parent.get("thread", parent)["id"]
        if link:
            check("nonRootOwner", bb("thread", "show", parent_id, timeout=remaining(driver.deadline))[
                "thread"]["parentThreadId"] == outer_id)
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
                for e in _events(instance)) == (2 if variant == "eighth" else 1) and not any(e["action"] == "native-invocation" for e in _events(instance)))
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

        decision_ids = []
        if decision:
            from bb_decision import DecisionTrial
            trial = DecisionTrial(decision, driver, check)
            trial.submit()
            decision_ids.append(trial.reference["decision"])
            # Do not let a later archive failure erase the response or its attribution.
            from bb_trial_evidence import decision_delivery
            driver.wait("owner-resume", lambda rows: any(e["action"] == "resume-receipt" and
                        e.get("handoff") == driver.handoff and e.get("predecessor") == trial.reference["run"]
                        for e in rows), trial.reference["run"])
            trial.observe_saved(_handoff_record(instance, driver.handoff))
            trial.summary["delivery"] = decision_delivery(trial.history(), trial.reference)
        elif variant == "combined":
            ready = driver.wait("repair-clearance", lambda events: next(
                (e for e in events if e["action"] == "repair-ready"), None))
            runs = list_runs()
            check("heldRepair", len(runs) == 9 and runs[-1]["runId"] == ready["runId"]
                  and runs[-1]["state"] == "running")
            lost = runs[3]["runId"]
            completion = driver.completion("apply-completion", lost)
            replay_notice("old Apply notice during repair", completion["notice"], "repair-replay", lost)
            driver.wait_name = "rendered-repair"
            summary["repairPreviews"] = observed_widget(instance, "repair", runs)
            driver.wait_name = "repair-inspection"
            old = bb("openspec-loop", "status", lost, context=ctx, timeout=remaining(driver.deadline))
            check("originalReplyLossRetained", old["runId"] == lost and old["execution"]["state"] == "failed"
                  and old["execution"]["acceptance"]["result"]["destination"] == "escalate"
                  and old["execution"]["current"] is False and len(list_runs()) == len(runs))
            driver.arm()
            repair_hold.unlink()
        elif variant == "eighth":
            accepted = wait_for_apply(driver, first)
            current = accepted["runId"]
            held = driver.completion("apply-completion", current)
            driver.wait_name = "restart"
            bb("thread", "wait", parent_id, "--status", "idle", "--timeout", "30s", context=ctx)
            check("progressBeforeRestart", held["progress"]["Verify"]["rounds"] == 1 and not held.get("settling"))
            instance.restart()
            restored = bb("openspec-loop", "status", current, context=ctx, timeout=remaining(driver.deadline))
            check("progressAfterRestart", restored["progress"] == held["progress"]
                  and restored["decisions"] == held["decisions"] and len(list_runs()) == 4)
            decision_ids.append(answer_decision("duringRepair", held, current, 4))
        elif not variant:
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
                pending = driver.completion("review-completion", review_run)
                driver.wait_name = "stale-answer"
                try:
                    bb("openspec-loop", "answer", submission["handoff"], initial_completion["attempt"],
                       first_decision, "--source", "human", "--answer", "Keep both modes.",
                       context=ctx, timeout=remaining(driver.deadline))
                except RuntimeError as error:
                    if "Stale owner decision." not in str(error):
                        raise
                    summary["staleAnswerRefusals"] = 1
                else:
                    check("staleAnswerRejected", False)
                observed = bb("openspec-loop", "status", review_run, context=ctx, timeout=remaining(driver.deadline))
                check("staleAnswerRejected", observed["decisions"] == pending["decisions"] and len(list_runs()) == 4)
                decision_ids.append(answer_decision("beyondScope", pending, review_run, 4))
                check("distinctPlanDecisions", len(set(decision_ids)) == 2)
        if stopped:
            held = driver.wait("progress-stop", lambda _: next((e for e in driver.reports()
                if not e.get("injected") and (e.get("stopReason") or {}).get("kind") == "checker-progress"), None))
            final = driver.completion("progress-stop", held["notification"])
            report["milestone"] = "verification-stopped"
            runs_before_duplicate = len(list_runs())
        else:
            final = driver.completion("archive-release")
            report["milestone"] = "revision-archive-confirmed"
            # Replay an old genuine notice after closeout as a separately tagged control.
            genuine = next(e for e in _events(instance) if e["action"] == "parent-report" and not e.get("injected"))
            driver.wait_name = "closed-replay"
            runs_before_duplicate = len(list_runs())
            if trial:
                trial.replay_answer()
            replay_notice("duplicate of genuine completion after closeout",
                          trial.notice if trial else genuine["notice"], "closed-replay",
                          trial.reference["run"] if trial else genuine["notification"])
        driver.wait_name, driver.run = "parent-idle", final["notification"]
        bb("thread", "wait", parent_id, "--status", "idle", "--timeout", "30s", context=ctx)
        driver.wait_name = "assertions"
        runs = list_runs()
        summary["executionsByPhase"] = []
        if variant:
            expected_phases, destinations = map(list, zip(*revisit_plan(variant)))
        else:
            expected_phases = ["Review", "Apply", "Revise", "Review",
                               *(["Revise", "Review"] if scope == "beyond" else []), "Apply", "Verify", "Archive"]
            destinations = ["next", "escalate", "next", *(["escalate", "next"] if scope == "beyond" else []),
                            "next", "next", "next", None]
        check("expectedTerminalRun", runs[-1]["runId"] == final["notification"]
              and final["handoff"] == submission["handoff"])
        record = _handoff_record(instance, submission["handoff"])
        check("oneRunPerExpectedPhase", len(runs) == len(expected_phases))
        worker_events = {}
        saved = []
        if variant:
            check("oneDecisionPerRequest", len(final.get("decisions", [])) == resolutions + expected_decisions)
            if resolutions:
                decision_ids = [d["id"] for d in final["decisions"]]
        for index, (run, stage, destination) in enumerate(zip(runs, expected_phases, destinations)):
            lost = stage == "Apply" and destination == "escalate" and delivery == "lost"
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
                answers_for_run = decision_ids[:destinations[:index].count("escalate")]
                check(f"ownerAnswerDeliveredAt{index}",
                      [answer["id"] for answer in run["answers"]] == answers_for_run)
            acceptance = saved_acceptance(record, run)
            saved.append(acceptance)
            if stage == "Archive":
                check("archiveUsesNativeEvidence", acceptance is None)
                continue
            check(f"saved{stage}OutcomeAt{index}", acceptance and acceptance["result"]["destination"] == destination)
            if destination == "escalate":
                decision_id = decision_ids[destinations[:index].count("escalate")]
                check(f"saved{stage}DecisionAt{index}", acceptance["revision"]["id"] == decision_id
                    and acceptance["requested"]["planRevision"] is True)
            if stage == "Verify" and destination == "next":
                check("allAcceptedVerifyChecksPreserved", saved_verify_checks(record, acceptance, final["outcome"]))
        events = _events(instance)
        report["verifyTiming"] = verification_timing(runs, saved, events)
        if variant:
            check_revisit(variant, runs, saved, events, final, check, composer=bool(trial))
        summary["orderedSteps"] = [phase.lower() for phase in expected_phases]
        summary["acceptedVerifyChecks"] = record.get("checks", [])
        summary["savedDestinationsByRun"] = destinations
        accepted = [e for e in events if e["action"] == "accepted-revision"]
        dropped = [e for e in events if e["action"] == "response-dropped-after-acceptance"]
        check("acceptedRevisionOnce", [e["runId"] for e in accepted] == [r["runId"] for r, dest in zip(runs, destinations)
              if r["phase"] == "Apply" and dest == "escalate"] and all(e["destination"] == "escalate" for e in accepted))
        check("responseLossAfterAcceptance", len(dropped) == int(delivery == "lost")
            and (not dropped or (accepted[0]["thread"] == dropped[0]["thread"]
                and events.index(accepted[0]) < events.index(dropped[0]))))
        boundaries = packaged_boundaries(root)
        check("exactWorkersAndGrants", [e["worker"] for e in boundaries if e["action"] == "spawn-created"] ==
              [e["thread"] for e in events if e["action"] == "cleared"] == [r["workerId"] for r in runs]
              and sum(e["action"] == "spawn-request" for e in boundaries) == len(runs))
        successors = {}
        for run in runs:
            if run.get("predecessor"):
                successors.setdefault(run["predecessor"], []).append(run["runId"])
        check("oneSuccessorPerCompletedRun", runs[0]["runId"] == first and successors == {
            prior["runId"]: [child["runId"]] for prior, child in zip(runs, runs[1:])})
        check("oldNoticeDoesNotDispatch", len(runs) == runs_before_duplicate)
        reviews = [e for e in events if e["action"] == "scope-reviewed"]
        revisions = [e for e in events if e["action"] == "plan-revised"]
        answers = [e for e in events if e["action"] == "owner-decision-answered"]
        check("orderedWriteClearances", [e["stage"] for e in events if e["action"] == "cleared"] == expected_phases)
        if not variant:
            check("ownerAnswerSequence", [e["decision"] for e in answers] == decision_ids)
            check("freshReviewAfterEveryAnswer", len(revisions) == len(reviews) - 1 == len(answers) == expected_decisions
                and all(events.index(answer) < events.index(revise) < events.index(review)
                    and revise["thread"] != review["thread"]
                    for answer, revise, review in zip(answers, revisions, reviews[1:])))
            check("scopeClassified", [e["destination"] for e in reviews] ==
                (["next", "escalate", "next"] if scope == "beyond" else ["next", "next"]))
        if stopped:
            check("heldWithoutArchive", final["checkoutReleased"] is False and not record.get("closed")
                  and not record.get("intent") and not record.get("outcome")
                  and not any(e["action"] in ("helper-launch", "native-invocation") for e in events)
                  and (instance.checkout / "openspec/changes/show-greeting").is_dir())
        else:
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
        delegated, transitions = scripted_transitions(instance, record, runs, saved, events, granted=bool(variant))
        report["deliveryCounts"] = safe_counts(transitions)
        check("claimsReleasedOnlyOnArchive", transitions["archiveReleases"] == int(not stopped))
        counts = report["deliveryCounts"] = verify_delivery(events, genuine, parent_id, submission, runs,
                                                             decisions=expected_decisions, resolutions=resolutions, stopped=stopped,
                                                             concurrent={run["runId"] for run in runs}, composer=bool(trial),
                                                             delegated=delegated)
        counts.update(transitions)
        genuine_notices = counts["acceptedNotices"]
        check("genuineCompletionNotices", genuine_notices == len(runs) - len(delegated))
        if trial:
            evidence["parent"] = trial.verify(genuine, events, final, runs)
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
        attribution = classify_interventions(evidence, notice_ids=fixture_notice_ids(genuine,
            [run["runId"] for run in runs if run["runId"] not in delegated]))
        complete = bool(children) and all(any(e.get("type") == "client/turn/requested" for e in rows)
            and any(e.get("type") == "turn/completed" for e in rows) for rows in evidence.values())
        count = attribution["count"] + owner_inputs if complete and isinstance(attribution["count"], int) else "unknown"
        summary.update(interventions=attribution, interventionCount=count,
            interventionEvidence="complete" if complete else "incomplete", injectedNoticeInputs=excluded,
            scriptedOwnerAnswerInputs=owner_inputs, genuineCompletionNotices=genuine_notices,
            parentTurns=sum(e.get("type") == "turn/started" for e in evidence["parent"]))
        check("injectedBatchesOnly", counts["injectedReports"] == excluded and counts["injectedAdvances"] == 2 * excluded)
        if complete:
            counts["approvals"] = attribution["observedApprovals"]
        counts.update(**interaction_counts(attribution, complete, owner_inputs, excluded),
                      interventionCount=count, workerTurns=sum(e["type"] == "turn/completed"
                      for rows in worker_events.values() for e in rows))
        summary["parentWakeUps"] = counts["parentWakeUps"]
        if variant == "combined":
            driver.wait_name = "rendered-release"
            counts["renderedPreviews"] = observed_widget(instance, "released", runs)
            driver.wait_name = "assertions"
        if trial:
            trial.verify_release(runs, attribution, complete)
        check("noUnplannedInterventions", complete and attribution["count"] == counts["approvals"] == 0
            and owner_inputs == expected_decisions - int(bool(trial)) and excluded == len(summary["controls"]) - owner_inputs)
        if trial:
            trial.later(runs, record)
        report["status"] = "passed"
    except Exception as error:
        if driver is not None:
            driver.freeze(error)
            if trial:
                # A failed wait may have captured only part of the decision.
                try:
                    trial.observe_saved(_handoff_record(instance, driver.handoff))
                except (KeyError, TypeError, ValueError, RuntimeError, OSError, sqlite3.Error):
                    pass
        raise
    finally:
        repair_hold.unlink(missing_ok=True)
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
            summary.setdefault("interventionEvidence", "incomplete")
