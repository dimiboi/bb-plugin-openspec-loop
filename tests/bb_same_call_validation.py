"""Packaged invalid-to-valid phase result in one deterministic BB worker turn."""
from bb_scripted_delivery import fixture_notice
from bb_scripted_delivery import notice_evidence
from bb_scripted_revision import saved_acceptance
from bb_test_instance import fixture_events, until
from bb_trial import configure_greeting_fixture, require
from bb_trial_evidence import phase_observation


def run_validation(instance, report, timeout):
    report["scenario"] = "scripted-same-call-validation"
    proof = report["validation"] = {"paidModelCalls": 0, "assertions": {}}

    def check(name, passed):
        proof["assertions"][name] = bool(passed)
        require(report, name, passed)

    configure_greeting_fixture(instance)
    root, bb = instance.root, instance.bb
    (root / "same-call-validation").touch()
    parent = bb("thread", "spawn", "--project", instance.project_id, "--environment", str(instance.checkout),
                "--machine", instance.machine["id"], "--provider", "acp-loop-fixture",
                "--model", "fixture", "--prompt", "Ready", timeout=timeout)
    owner = parent.get("thread", parent)["id"]
    (root / "owner").write_text(owner)
    bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s")
    launch = bb("openspec-loop", "start", "show-greeting", context={"BB_THREAD_ID": owner})
    run = launch["runId"]
    history = until(lambda: (events if any(fixture_notice(row, run) for row in events) else None)
                    if (events := instance.thread_events(owner)) else None, timeout)
    bb("thread", "wait", owner, "--status", "idle", "--timeout", "30s")
    history = instance.thread_events(owner)
    check("genuineNoticeAccepted", notice_evidence(history, run, None).get("accepted") == "observed")
    records = instance.loop_records(owner)
    attempts = instance.loop_attempts(owner)
    check("oneBoundReview", len(records) == len(attempts) == 1 and attempts[0]["runId"] == run)
    attempt = attempts[0]
    worker_events = instance.thread_events(attempt["workerId"])
    initial_requests = sum(e["type"] == "client/turn/requested" for e in worker_events)
    proof["workerRequests"] = initial_requests
    proof["correctiveTurns"] = max(0, sum(e["type"] == "turn/started" for e in worker_events) - 1)
    phase_observation(instance, attempt, events=worker_events)
    check("zeroCorrectiveTurns", initial_requests == 1 and proof["correctiveTurns"] == 0)
    validation = [e for e in fixture_events(root) if e["action"].startswith("same-call-validation-")]
    check("invalidThenValidSameCall", [e["action"] for e in validation] ==
          ["same-call-validation-rejected", "same-call-validation-accepted"]
          and all(e["thread"] == attempt["workerId"] and e["runId"] == run
                  and e["callId"] == attempt["callId"] for e in validation))
    accepted = saved_acceptance(records[0], attempt)
    check("oneAcceptedResult", len(records[0]["acceptances"]) == 1 and accepted
          and accepted["result"]["destination"] == "next" and attempt["state"] == "completed")
    report["status"] = "passed"
