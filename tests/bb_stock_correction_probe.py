"""Unpaid stock corrective-input provenance probe using the shared ACP fixture."""

import argparse
import hashlib
import json
from pathlib import Path
import time

from bb_live_probe import classify_interventions
from bb_scripted_revision import configure_revision_fixture
from bb_test_instance import APP, REPO, stop_on_signals
from bb_trial import execute, fixture_events
from bb_stock_corrections import (
    classify_trial_interventions,
    correction_ordinal,
    CORRECTION,
)

SOURCE = """export const meta = {name:"stock-correction-probe",description:"Observe a stock corrective input",phases:[{title:"Verify"}]};
phase("Verify");
return await agent("LOOP_FIXTURE_STOCK_CORRECTION", {phase:"Verify",provider:"acp-loop-fixture",model:"fixture",reasoningLevel:"medium",schema:{type:"object",additionalProperties:false,required:["receipt"],properties:{receipt:{type:"string",enum:["fixture-corrected"]}}}});"""


def run_probe(instance, report, timeout=60):
    report["scenario"] = "unpaid-stock-correction-provenance"
    probe = report["correction"] = {
        "paidModelCalls": 0,
        "driverWorkerInputs": 0,
        "assertions": {},
    }

    bundled_handler = APP / "server/dist/builtin-plugins/workflows/dist/server.js"
    probe["stockProvenance"] = {
        "pluginId": "workflows",
        "source": "bundled",
        "handlerSha256": hashlib.sha256(bundled_handler.read_bytes()).hexdigest(),
    }

    def check(name, value):
        probe["assertions"][name] = bool(value)
        assert value, name

    configure_revision_fixture(instance, notices="single")
    (instance.root / "stock-correction-probe").touch()
    instance.bb("plugin", "config", "workflows", "set", "maxActiveRuns", "1")
    instance.bb("plugin", "config", "workflows", "set", "maxAgentCalls", "1")
    instance.bb("plugin", "config", "workflows", "set", "maxConcurrentAgents", "1")
    parent = instance.bb(
        "thread",
        "spawn",
        "--project",
        instance.project_id,
        "--environment",
        str(instance.checkout),
        "--machine",
        instance.machine["id"],
        "--provider",
        "acp-loop-fixture",
        "--model",
        "fixture",
        "--reasoning-level",
        "medium",
        "--permission-mode",
        "accept-edits",
        "--prompt",
        "Ready",
    )
    parent = parent.get("thread", parent)["id"]
    ctx = {"BB_THREAD_ID": parent}
    run, worker = None, None
    try:
        launched = instance.bb(
            "workflows", "run", "--script", SOURCE, "--args", "{}", context=ctx
        )
        run = launched.get("runId") or launched.get("id")
        deadline = time.monotonic() + min(timeout, 120)
        rows = []
        while time.monotonic() < deadline:
            rows = instance.history(run, ctx)
            result = next(row for row in rows if row.get("type") == "run")
            if result.get("status") in ("succeeded", "failed", "cancelled"):
                break
            time.sleep(0.2)
        calls = [row for row in rows if row.get("type") == "call"]
        check("oneStockCall", len(calls) == 1)
        call = calls[0]
        worker = call["childThreadId"]
        instance.bb(
            "thread",
            "wait",
            worker,
            "--status",
            "idle",
            "--timeout",
            "15s",
            context=ctx,
        )
        rows = instance.history(run, ctx)
        call = next(row for row in rows if row.get("type") == "call")
        stock = next(row for row in rows if row.get("type") == "run")
        events = instance.thread_events(worker)
        parent_events = instance.thread_events(parent)
        info = instance.bb("thread", "show", worker)
        thread = info.get("thread", info)
        requests = [
            event for event in events if event.get("type") == "client/turn/requested"
        ]
        probe["observedRequestCount"] = len(requests)
        probe["observedCallBeforeAssertion"] = {
            key: call.get(key)
            for key in (
                "status",
                "phase",
                "source",
                "repairAttempts",
                "providerRetryAttempts",
            )
        }
        probe["observedRequestProvenance"] = [
            {
                "seq": event.get("seq"),
                "source": event.get("data", {}).get("source"),
                "originPluginId": event.get("data", {}).get("originPluginId"),
                "initiator": event.get("data", {}).get("initiator"),
            }
            for event in requests
        ]
        check("twoWorkerRequests", len(requests) == 2)
        check(
            "sameBoundStockWorker",
            call["childThreadId"] == worker
            and thread.get("originPluginId") == "workflows"
            and thread.get("lifecycleOwnerThreadId") == parent,
        )
        check(
            "oneStockRepairNotProviderRetry",
            call.get("repairAttempts") == 1 and call.get("providerRetryAttempts") == 0,
        )
        check(
            "successfulSameCallResult",
            stock.get("status") == "succeeded"
            and call.get("status") == "succeeded"
            and call.get("result") == {"receipt": "fixture-corrected"},
        )
        lifecycle = []
        turns = {}
        for event in events:
            turn = event.get("scope", {}).get("turnId")
            if turn is not None and turn not in turns:
                turns[turn] = "turn-" + str(len(turns) + 1)
        for index, event in enumerate(requests):
            data = event["data"]
            request = data.get("requestId")
            accepted = next(
                (
                    row
                    for row in events
                    if row.get("type") == "turn/input/accepted"
                    and row.get("data", {}).get("clientRequestId") == request
                ),
                None,
            )
            inputs = data.get("input", [])
            lifecycle.append(
                {
                    "ordinal": index,
                    "seq": event.get("seq"),
                    "source": data.get("source"),
                    "originPluginId": data.get("originPluginId"),
                    "initiator": data.get("initiator"),
                    "senderIsOwningParent": data.get("senderThreadId") == parent,
                    "senderPresent": data.get("senderThreadId") is not None,
                    "requestKeys": sorted(data),
                    "targetKind": data.get("target", {}).get("kind"),
                    "inputShape": [
                        {
                            "type": item.get("type"),
                            "visibility": item.get("visibility"),
                            "textBytes": len(item.get("text", "").encode()),
                            "textSha256": hashlib.sha256(
                                item.get("text", "").encode()
                            ).hexdigest(),
                        }
                        for item in inputs
                    ],
                    "acceptedSeq": accepted.get("seq") if accepted else None,
                    "acceptedTurn": turns.get(accepted.get("scope", {}).get("turnId"))
                    if accepted
                    else None,
                    "isFirstStockCorrection": len(inputs) == 1
                    and inputs[0].get("type") == "text"
                    and inputs[0]
                    .get("text", "")
                    .startswith("Structured result missing or invalid (")
                    and inputs[0].get("text", "").endswith("Corrective turn 1 of 2."),
                }
            )
        initial, correction = lifecycle
        probe["publicRequests"] = lifecycle
        check(
            "stockSpawnProvenance",
            initial["source"] == "spawn" and initial["originPluginId"] == "workflows",
        )
        check(
            "stockCorrectiveProvenance",
            correction["source"] == "tell"
            and correction["originPluginId"] == "workflows"
            and correction["targetKind"] in ("auto", "new-turn")
            and correction["isFirstStockCorrection"],
        )
        check(
            "bothInputsAccepted",
            all(row["acceptedSeq"] is not None for row in lifecycle),
        )
        observations = fixture_events(instance.root)
        ended = [
            row
            for row in observations
            if row.get("action") == "stock-correction-ended-without-result"
        ]
        submitted = [
            row
            for row in observations
            if row.get("action") == "stock-correction-submitted"
        ]
        check(
            "endedOnceThenSubmittedSameWorker",
            len(ended) == len(submitted) == 1
            and ended[0]["thread"] == submitted[0]["thread"] == worker,
        )
        baseline = classify_interventions({parent: parent_events, worker: events})
        attributed = classify_trial_interventions(
            {
                "parent": parent,
                "eventsComplete": True,
                "events": {parent: parent_events, worker: events},
                "calls": [call],
                "runs": [stock],
                "threadInventory": [thread],
            }
        )
        probe["attributedInputs"] = attributed
        probe["stockBindingFacts"] = {
            "senderAccountMatchesSpawn": requests[1]["data"].get("senderUserId")
            == requests[0]["data"].get("senderUserId"),
            "senderAccountPresent": requests[1]["data"].get("senderUserId") is not None,
            "explicitActorKind": requests[1]["data"].get("actor", {}).get("kind")
            if isinstance(requests[1]["data"].get("actor"), dict)
            else None,
            "regexOrdinals": [correction_ordinal(row) for row in requests],
            "fixedSuffixMatches": requests[1]["data"]["input"][0]["text"].endswith(
                "). Call bb_workflow_result with one value matching the required schema. Corrective turn 1 of 2."
            ),
            "inputKinds": [row.get("type") for row in requests[1]["data"]["input"]],
            "regexMatchesText": bool(
                CORRECTION.fullmatch(requests[1]["data"]["input"][0]["text"])
            ),
            "requestEventTypes": [row.get("type") for row in requests],
            "runMatchesCall": call.get("runId") == stock.get("id"),
            "runOwnerMatches": stock.get("originThreadId") == parent,
            "workerProjectMatches": thread.get("projectId") == stock.get("projectId"),
            "workerEnvironmentMatches": thread.get("environmentId")
            == stock.get("environmentId"),
            "callStartedAt": call.get("startedAt"),
            "callFinishedAt": call.get("finishedAt"),
            "workerEventLifecycle": [
                {
                    "type": row["type"],
                    "seq": row.get("seq"),
                    "createdAt": row.get("createdAt"),
                    "turn": turns.get(row.get("scope", {}).get("turnId")),
                    "status": row.get("data", {}).get("status"),
                }
                for row in events
                if row.get("type")
                in (
                    "client/turn/requested",
                    "turn/started",
                    "turn/input/accepted",
                    "turn/completed",
                )
            ],
        }
        check(
            "stockCorrectionSeparatelyAttributed",
            attributed["count"] == 0
            and attributed["expectedStockCorrectionCount"] == 1,
        )
        probe.update(
            stock={
                "runStatus": stock.get("status"),
                "callStatus": call.get("status"),
                "source": call.get("source"),
                "phase": call.get("phase"),
                "repairAttempts": call.get("repairAttempts"),
                "providerRetryAttempts": call.get("providerRetryAttempts"),
            },
            worker={
                "originPluginId": thread.get("originPluginId"),
                "ownerMatches": thread.get("lifecycleOwnerThreadId") == parent,
                "requestCount": len(requests),
                "turnsStarted": sum(
                    row.get("type") == "turn/started" for row in events
                ),
                "turnsCompleted": sum(
                    row.get("type") == "turn/completed" for row in events
                ),
            },
            publicRequests=lifecycle,
            baselineAttribution=baseline,
            attributedInputs=attributed,
        )
        report["status"] = "passed"
    finally:
        if run:
            try:
                instance.bb("workflows", "stop", run, context=ctx)
            except Exception:
                pass
        for thread in (worker, parent):
            if thread:
                try:
                    instance.bb("thread", "stop", thread)
                except Exception:
                    pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=REPO)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--timeout", type=int, default=60)
    args = parser.parse_args()
    report = execute(args.source, args.report, timeout=args.timeout, scenario=run_probe)
    print(json.dumps({"status": report["status"], "report": str(args.report)}))
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    stop_on_signals()
    raise SystemExit(main())
