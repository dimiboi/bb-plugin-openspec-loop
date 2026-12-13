import copy
import unittest
from bb_stock_corrections import classify_trial_interventions, may_resample_stock_proof
from test_bb_live_probe import event

TEXT = "Structured result missing or invalid (missing). Call bb_workflow_result with one value matching the required schema. Corrective turn 1 of 2."


def evidence():
    owner, worker = "thr_fixture_parent", "thr_fixture_worker"
    rows = [
        event(
            "client/turn/requested",
            1,
            requestId="creq_fixture_first",
            source="spawn",
            originPluginId="workflows",
            target={"kind": "thread-start"},
            input=[{"type": "text", "text": "fixture task"}],
        ),
        event("turn/started", 2, "turn-fixture-first"),
        event(
            "turn/input/accepted",
            3,
            "turn-fixture-first",
            clientRequestId="creq_fixture_first",
        ),
        event("turn/completed", 4, "turn-fixture-first", status="completed"),
        event(
            "client/turn/requested",
            5,
            requestId="creq_fixture_corrective",
            source="tell",
            originPluginId="workflows",
            initiator="user",
            senderThreadId=None,
            senderUserId=None,
            target={"kind": "new-turn"},
            input=[{"type": "text", "text": TEXT}],
        ),
        event("turn/started", 6, "turn-fixture-second"),
        event(
            "turn/input/accepted",
            7,
            "turn-fixture-second",
            clientRequestId="creq_fixture_corrective",
        ),
        event("turn/completed", 8, "turn-fixture-second", status="completed"),
    ]
    return {
        "parent": owner,
        "eventsComplete": True,
        "events": {owner: [event("client/turn/requested", 1)], worker: rows},
        "calls": [
            {
                "id": "fixture-call",
                "runId": "wfr_fixture_run",
                "childThreadId": worker,
                "phase": "Verify",
                "source": "live",
                "repairAttempts": 1,
                "providerRetryAttempts": 0,
                "startedAt": 0,
                "finishedAt": 9,
            }
        ],
        "runs": [
            {
                "id": "wfr_fixture_run",
                "originThreadId": owner,
                "projectId": "fixture-project",
                "environmentId": "fixture-environment",
            }
        ],
        "threadInventory": [
            {
                "id": worker,
                "originPluginId": "workflows",
                "lifecycleOwnerThreadId": owner,
                "projectId": "fixture-project",
                "environmentId": "fixture-environment",
            }
        ],
    }


class CorrectionAttributionTests(unittest.TestCase):
    def test_exact_stock_counter_worker_and_lifecycle_authorize_default_user_input(
        self,
    ):
        item = evidence()
        before = copy.deepcopy(item)
        result = classify_trial_interventions(item)
        self.assertEqual(result["count"], 0)
        self.assertEqual(result["expectedStockCorrectionCount"], 1)
        self.assertTrue(result["expectedStockCorrections"][0]["inputAccepted"])
        self.assertEqual(item, before)

    def test_install_account_on_authenticated_stock_sends_matches_spawn(self):
        item = evidence()
        rows = item["events"]["thr_fixture_worker"]
        rows[0]["data"]["senderUserId"] = "fixture-install-account"
        rows[4]["data"]["senderUserId"] = "fixture-install-account"
        result = classify_trial_interventions(item)
        self.assertEqual(result["count"], 0)
        self.assertEqual(result["expectedStockCorrectionCount"], 1)
        item["calls"][0]["repairAttempts"] = 0
        stale = classify_trial_interventions(item)
        self.assertEqual(stale["count"], "unknown")
        self.assertTrue(may_resample_stock_proof(stale, 0, 0))
        rows[4]["data"]["senderUserId"] = "fixture-other-account"
        different = classify_trial_interventions(item)
        self.assertEqual(different["knownHumanCount"], 1)
        self.assertFalse(may_resample_stock_proof(different, 0, 0))

    def test_queued_genuine_stock_dispatch_is_known_automation_without_a_human_claim(
        self,
    ):
        item = evidence()
        item["events"]["thr_fixture_worker"] = item["events"]["thr_fixture_worker"][:5]
        result = classify_trial_interventions(item)
        self.assertEqual(result["count"], 0)
        self.assertEqual(
            result["expectedStockCorrections"][0]["lifecycle"], "queued-stock-dispatch"
        )

    def test_copied_owner_prompt_is_counted_even_with_matching_text(self):
        item = evidence()
        request = item["events"]["thr_fixture_worker"][4]["data"]
        request.pop("originPluginId")
        request["actor"] = {"kind": "user"}
        request["senderUserId"] = "fixture-user"
        result = classify_trial_interventions(item)
        self.assertEqual(result["count"], 1)
        self.assertEqual(result["knownHumanCount"], 1)
        self.assertEqual(result["expectedStockCorrectionCount"], 0)

    def test_missing_or_conflicting_provenance_stays_unknown(self):
        for mutate in (
            lambda x: x["calls"][0].update(repairAttempts=0),
            lambda x: x["calls"][0].update(childThreadId="thr_fixture_other"),
            lambda x: x["threadInventory"][0].update(originPluginId="unknown"),
            lambda x: x["events"]["thr_fixture_worker"][4]["data"].pop(
                "originPluginId"
            ),
            lambda x: x.update(eventsComplete=False),
            lambda x: x["events"]["thr_fixture_worker"][3].update(seq=9),
        ):
            item = evidence()
            mutate(item)
            result = classify_trial_interventions(item)
            self.assertEqual(result["count"], "unknown")
            self.assertEqual(result["knownHumanCount"], 0)
            self.assertEqual(result["expectedStockCorrectionCount"], 0)

    def test_approval_is_never_filtered_by_stock_correction_proof(self):
        item = evidence()
        item["events"]["thr_fixture_worker"].append(
            event(
                "system/interaction/lifecycle",
                9,
                interaction={
                    "id": "fixture-approval",
                    "status": "resolved",
                    "resolution": {"actor": {"kind": "user"}, "decision": "approved"},
                },
            )
        )
        result = classify_trial_interventions(item)
        self.assertEqual(result["count"], 1)
        self.assertEqual(result["expectedStockCorrectionCount"], 1)

    def test_duplicate_ordinal_or_unbound_phase_is_not_expected(self):
        for mutate in (
            lambda x: x["events"]["thr_fixture_worker"].append(
                copy.deepcopy(x["events"]["thr_fixture_worker"][4])
            ),
            lambda x: x["calls"][0].update(phase="Apply"),
            lambda x: x["calls"][0].update(source="cache"),
        ):
            item = evidence()
            mutate(item)
            self.assertEqual(
                classify_trial_interventions(item)["expectedStockCorrectionCount"], 0
            )

    def test_stale_counter_is_resampled_bounded_without_whitelisting(self):
        item = evidence()
        item["calls"][0]["repairAttempts"] = 0
        stale = classify_trial_interventions(item)
        self.assertEqual(stale["count"], "unknown")
        self.assertTrue(may_resample_stock_proof(stale, 0, 0))
        self.assertFalse(may_resample_stock_proof(stale, 3, 0))
        self.assertFalse(may_resample_stock_proof(stale, 0, 10))
        item["calls"][0]["repairAttempts"] = 1
        self.assertEqual(classify_trial_interventions(item)["count"], 0)

    def test_owner_approval_and_wrong_origin_do_not_receive_resample_window(self):
        for mutate in (
            lambda x: x["events"]["thr_fixture_worker"][4]["data"].update(
                originPluginId="owner"
            ),
            lambda x: x["events"]["thr_fixture_worker"][4]["data"].update(
                actor={"kind": "user"}
            ),
            lambda x: x["events"]["thr_fixture_worker"].append(
                event(
                    "system/interaction/lifecycle",
                    9,
                    interaction={"id": "fixture-approval", "status": "pending"},
                )
            ),
        ):
            item = evidence()
            item["calls"][0]["repairAttempts"] = 0
            mutate(item)
            self.assertFalse(
                may_resample_stock_proof(classify_trial_interventions(item), 0, 0)
            )


if __name__ == "__main__":
    unittest.main()
