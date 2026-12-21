"""Unpaid evidence, native boundary, and driver tests for revision continuation."""
import copy
import json
from pathlib import Path
import tempfile
import sqlite3
import subprocess
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from bb_live_revision import (PHASES, CHILD, PARENT, FIXTURE_SELECTION, PERMISSION_MODE, ROLE_PROVIDERS,
                              assess, assignment, parent_archive_receipt, permission_compatibility, run_live_revision,
                              terminal_settlement_blocker, verification_timing, phase_receipt, receipt_audit,
                              canonical_digest, capture_acceptances, public_wire_evidence)
from test_bb_live_probe import event, notice
from bb_test_instance import NODE


def command(text, when, turn):
    return event("item/completed", when, turn, item={"type": "commandExecution", "id": "fixture-command-" + str(when),
                 "command": text, "status": "completed", "exitCode": 0})


def valid_evidence():
    parent = "thr_fixture_parent"
    events = {parent: [event("client/turn/requested", 1, initiator="user"), event("turn/started", 5),
        command("bb openspec-loop start show-greeting --json", 15, "turn-fixture-1"),
        event("turn/completed", 20)]}
    runs, calls, acceptances = [], [], {}
    cursor = 0
    for index in range(2):
        run = "wfr_fixture_run_" + str(index)
        created, finished, received, wake, advanced, ended = (10 + index * 100, 30 + index * 100,
                                                              40 + index * 100, 50 + index * 100,
                                                              60 + index * 100, 120 + index * 100)
        runs.append(dict(id=run, status="succeeded" if index else "failed", createdAt=created, finishedAt=finished,
            originThreadId=parent, notificationOutcome="delivered", sourceHash="fixture-source",
            args={"handoff": "fixture-handoff", "attempt":"fixture-attempt-"+str(index),
                  **({"entry": "revise", "revisionId": "fixture-revision"} if index else {})},
            resumedFromRunId="wfr_fixture_run_" + str(index - 1) if index else None))
        turn = "turn-fixture-" + str(index + 2)
        events[parent].extend([notice(run, received), event("turn/started", wake, turn),
            command("bb openspec-loop advance " + run + " --json", advanced, turn),
            event("turn/completed", ended, turn)])
        if index == 1:
            events[parent][-2]["data"]["item"]["aggregatedOutput"] = "Final output:\n" + json.dumps({
                "workflowId": run, "disposition": "confirmed-archive", "checkoutReleased": True})
        for phase in (["Review", "Apply"] if index == 0 else PHASES[2:]):
            child = "thr_fixture_child_" + str(cursor)
            selected = CHILD if phase == "Verify" else FIXTURE_SELECTION
            calls.append(dict(id="fixture-call-" + str(cursor), runId=run, phase=phase, createdAt=created + cursor / 10,
                status="failed" if index == 0 and phase == "Apply" else "succeeded", childThreadId=child, resolvedProvider=selected["provider"],
                resolvedModel=selected["model"], resolvedReasoningLevel=selected["reasoningLevel"]))
            if phase != 'Archive' and not (index == 0 and phase == 'Apply'):
                result={'kind':'clean' if phase in ('Review','Verify') else 'done','evidence':phase+' accepted evidence',
                        'findings':[],'checks':['fixture-check-'+str(n) for n in range(7)] if phase=='Verify' else []}
                context={'version':2,'handoff':'fixture-handoff','attempt':runs[-1]['args']['attempt'],'run':run,
                         'call':calls[-1]['id'],'worker':child,'phase':phase,'fingerprint':'f'*64,'result':result}
                acceptances[calls[-1]['id']]={'context':context,'acceptedAt':finished-1}
                calls[-1]['result']=phase_receipt(context)
            events[child] = [event("client/turn/requested", created + 1), event("turn/started", created + 2),
                             event("turn/completed", finished - 1)]
            cursor += 1
    effective = {parent: [PARENT.copy() for _ in range(7)], "thr_fixture_child_5": [CHILD.copy()]}
    for rows in events.values():
        for row in rows:
            if row.get("type") == "client/turn/requested":
                row["data"]["execution"] = {"permissionMode": PERMISSION_MODE}
    return dict(parent=parent, events=events, runs=runs, calls=calls, eventsComplete=True, threadCount=8,
        effective=effective, fixtureResult=True, archiveArtifacts=True, sourceHash="fixture-source",acceptances=acceptances,
        final={"disposition": "confirmed-archive", "checkoutReleased": True,
               'outcome':{'checks':['fixture-check-'+str(n) for n in range(7)]}}, fault=[
            {"action": "accepted-revision", "runId": runs[0]["id"], "thread": "thr_fixture_child_1", "reroute": "revise"},
            {"action": "response-dropped-before-stock", "thread": "thr_fixture_child_1"},
            {"action": "plan-revised", "thread": "thr_fixture_child_2"},
            {"action": "scope-reviewed", "thread": "thr_fixture_child_3", "scope": "within-scope"},
            {"action": "native-invocation"},
            {"action": "cleared", "stage": "Apply", "runId": runs[0]["id"]},
            {"action": "cleared", "stage": "Apply", "runId": runs[1]["id"]}])


def coalesced_evidence():
    observed=valid_evidence()
    parent=observed['parent']
    original=observed['events'][parent]
    rows=[*original[:4],event('turn/started',50,'turn-fixture-2'),event('turn/completed',420,'turn-fixture-2')]
    for index,run in enumerate(observed['runs']):
        incoming=copy.deepcopy(next(row for row in original if row.get('type')=='client/turn/requested' and
                                    run['id'] in json.dumps(row.get('data',{}))))
        request='creq_fixture_notice_'+str(index)
        incoming['data']['requestId']=request
        when=51 if index==0 else incoming['createdAt']+1
        accepted=event('turn/input/accepted',when,'turn-fixture-2',clientRequestId=request)
        executed=copy.deepcopy(next(row for row in original if row.get('type')=='item/completed' and
                                    run['id'] in row.get('data',{}).get('item',{}).get('command','')))
        executed['scope']['turnId']='turn-fixture-2'
        rows.extend([incoming,accepted,executed])
    observed['events'][parent]=sorted(rows,key=lambda row:row['seq'])
    observed['effective'][parent]=[PARENT.copy() for _ in range(2)]
    observed['strictNoticeBindings']=True
    return observed


class EvidenceTests(unittest.TestCase):
    def test_public_wire_capture_preserves_issued_submitted_and_redacts_refusal(self):
        observed=valid_evidence()
        receipt=observed['calls'][5]['result']
        rows=observed['events']['thr_fixture_child_5']
        rows[2:2]=[
            event('item/completed',415,item={'type':'toolCall','tool':'openspec_loop_phase','arguments':{'action':'opened','source':'fixture-path'},
                'result':{'accepted':False,'correction':{'action':'opened','missing':['digest']}}}),
            event('item/completed',416,item={'type':'toolCall','tool':'openspec_loop_phase','arguments':{'action':'opened','source':'fixture-path','digest':'f'*64},'result':{'accepted':True}}),
            event('item/completed',417,item={'type':'toolCall','tool':'openspec_loop_phase','arguments':{'action':'result'},'result':{'workflowResult':receipt}}),
            event('item/completed',418,item={'type':'toolCall','tool':'bb_workflow_result','arguments':{'value':receipt},'result':{'accepted':True}})]
        proof=public_wire_evidence(observed)
        worker=proof['workers'][0]
        self.assertEqual(worker['opened'][0]['missing'],['digest'])
        self.assertTrue(worker['opened'][1]['accepted'])
        self.assertTrue(worker['submittedMatchesIssued'])
        self.assertEqual(worker['issued'][0]['wire']['receipt'],receipt['receipt'])
        rows[-1]=event('item/completed',419,item={'type':'agentMessage','text':'private diagnostic for fixture@example.invalid'})
        serialized = json.dumps(public_wire_evidence(observed))
        self.assertNotIn('fixture@example.invalid', serialized)
        self.assertNotIn('private diagnostic', serialized)
        rows[-2]['data']['item']['arguments']['value']={'receipt':'unrecorded','reason':'Opened skill source differs.'}
        self.assertFalse(public_wire_evidence(observed)['workers'][0]['submittedMatchesIssued'])

    def test_receipt_is_exact_and_bound_to_full_saved_evidence(self):
        for field,value in (('digest','0'*64),('version',True),('retryable',True),('evidence','unexpected')):
            self.reject(lambda e,field=field,value=value:e['calls'][5]['result'].update({field:value}))
        for field in ('handoff','attempt','run','call','worker','phase','fingerprint'):
            self.reject(lambda e,field=field:e['acceptances']['fixture-call-5']['context'].update({field:'fixture-other'}))
        self.reject(lambda e:e['acceptances']['fixture-call-5']['context']['result']['checks'].pop())
        self.reject(lambda e:e.update(acceptances={}))
        observed=valid_evidence()
        context=observed['acceptances']['fixture-call-5']['context']
        context['result']['checks'].pop()
        observed['calls'][5]['result']=phase_receipt(context)
        self.assertNotEqual(assess(observed)['status'],'passed')

    def test_receipt_carries_typed_routing_and_rejects_the_old_prefixes(self):
        observed=valid_evidence()
        context=observed['acceptances']['fixture-call-5']['context']
        receipt=phase_receipt(context)
        self.assertEqual(set(receipt),{'receipt','kind'})
        self.assertTrue(receipt['receipt'].startswith('loop-rc-v1:'))
        context['result']['kind']='blocked'
        context['result']['retryable']=True
        context['result']['reroute']='revise'
        routed=phase_receipt(context)
        self.assertEqual({key:routed[key] for key in routed if key!='receipt'},{'kind':'blocked','retryable':True,'reroute':'revise'})
        observed['calls'][5]['result']=routed
        verify=next(row for row in receipt_audit(observed) if row['phase']=='Verify')
        self.assertTrue(verify['stockReceiptMatchesFullAcceptance'])
        observed['calls'][5]['result']={key:value for key,value in routed.items() if key!='reroute'}
        self.assertFalse(next(row for row in receipt_audit(observed) if row['phase']=='Verify')['stockReceiptMatchesFullAcceptance'])
        for value in ({'receipt':'loop-ack-v1:'+'0'*64},{'receipt':'loop-rc-v1:'+'0'*64,'kind':'clean'},True):
            observed['calls'][5]['result']=value
            self.assertFalse(next(row for row in receipt_audit(observed) if row['phase']=='Verify')['stockReceiptMatchesFullAcceptance'])

    def test_ack_canonical_json_matches_native_node_unicode_encoding(self):
        observed=valid_evidence()
        context=observed['acceptances']['fixture-call-5']['context']
        context['result']['evidence']='Café fixture ✓'
        source=('import {createHash} from "node:crypto"; import {readFileSync} from "node:fs"; '
                'const value=JSON.parse(readFileSync(0,"utf8")); '
                'const body=JSON.stringify(value,(_,v)=>v && typeof v==="object" && !Array.isArray(v) '
                '? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v); '
                'process.stdout.write(createHash("sha256").update(body).digest("hex"));')
        digest=subprocess.check_output([NODE,'--input-type=module','-e',source],
                                       input=json.dumps(context,ensure_ascii=False),text=True)
        self.assertEqual(canonical_digest(context),digest)

    def test_complete_recovery_chain_and_allowlisted_report(self):
        observed = valid_evidence()
        result = assess(observed)
        self.assertEqual(result["status"], "passed", result)
        self.assertEqual(result["childDispatches"], 7)
        self.assertEqual(result["stockRuns"], 2)
        self.assertEqual(result["interventionCount"], 0)
        self.assertEqual(result["effectiveSelections"][0]["observed"][0], PARENT)
        self.assertEqual(result["effectiveSelections"][1]["observed"], [CHILD])
        self.assertFalse(result["usage"]["available"])
        for forbidden in ("thr_fixture", "wfr_fixture", "fixture-source", "commandExecution", "createdAt"):
            self.assertNotIn(forbidden, json.dumps(result))

    def reject(self, mutate):
        observed = valid_evidence()
        mutate(observed)
        self.assertNotEqual(assess(observed)["status"], "passed")

    def test_lost_acceptance_and_single_successor_are_proven(self):
        self.reject(lambda e: e["fault"].pop(0))
        self.reject(lambda e: e["fault"].pop(1))
        self.reject(lambda e: e["fault"][1].update(runId="wfr_fixture_other"))
        self.reject(lambda e: e["fault"].insert(0, copy.deepcopy(e["fault"][0])))
        self.reject(lambda e: e["calls"].append(copy.deepcopy(e["calls"][2])))
        self.reject(lambda e: e["runs"][1].update(resumedFromRunId="wfr_fixture_other"))
        self.reject(lambda e: e["calls"][2].update(phase="Apply"))
        self.reject(lambda e: e["runs"][1]["args"].update(handoff="fixture-other"))
        self.reject(lambda e: e["runs"][1]["args"].pop("revisionId"))
        self.reject(lambda e: e["runs"][1]["args"].update(entry="review"))
        # The deleted per-phase step lineage is refused.
        self.reject(lambda e: e["runs"][1]["args"].update(step="Revise"))

    def test_exactly_one_attributable_denied_stock_retry_is_counted(self):
        observed = valid_evidence()
        retry = copy.deepcopy(observed["calls"][1])
        retry.update(id="fixture-retry", childThreadId="thr_fixture_retry", createdAt=10.2)
        observed["calls"].insert(2, retry)
        observed["events"]["thr_fixture_retry"] = copy.deepcopy(observed["events"]["thr_fixture_child_1"])
        observed["threadCount"] += 1
        self.assertNotEqual(assess(observed)["status"], "passed")
        observed["fault"].append({"action": "revision-retry-denied", "runId": observed["runs"][0]["id"]})
        result = assess(observed)
        self.assertEqual(result["status"], "passed", result)
        self.assertEqual(result["childDispatches"], 8)
        self.assertEqual(result["stockCallsByRun"], [3, 5])
        self.assertEqual(result["deniedStockApplyRetries"], 1)
        observed["fault"].append({"action": "cleared", "stage": "Apply", "runId": observed["runs"][0]["id"]})
        self.assertNotEqual(assess(observed)["status"], "passed")

    def test_native_parent_must_advance_actual_completed_id_in_wake_turn(self):
        self.reject(lambda e: e["events"][e["parent"]].__setitem__(4, notice("wfr_fixture_other", 40)))
        self.reject(lambda e: e["events"][e["parent"]][6]["data"]["item"].update(command="bb openspec-loop advance wfr_fixture_other --json"))
        self.reject(lambda e: e["events"][e["parent"]][6].update(createdAt=130))
        self.reject(lambda e: e["runs"][1].update(createdAt=45))
        self.reject(lambda e: e["runs"][1].update(originThreadId="thr_fixture_other"))
        self.reject(lambda e: e["events"][e["parent"]][6]["data"]["item"].update(command="bb openspec-loop resume fixture --json"))
        self.reject(lambda e: e["runs"][0].update(notificationOutcome="pending"))

    def test_approval_or_extra_input_cannot_be_zero_interventions(self):
        for thread in ("thr_fixture_parent", "thr_fixture_child_5"):
            self.reject(lambda e: e["events"][thread].append(event("client/turn/requested", 900, initiator="user")))
            self.reject(lambda e: e["events"][thread].append(event("system/interaction/lifecycle", 900,
                interaction={"id": "fixture-approval", "status": "resolved", "resolution": {"decision": "approved"}})))

    def test_missing_native_evidence_blocks_a_positive_claim(self):
        self.reject(lambda e: e.update(effective={}))
        self.reject(lambda e: e["effective"][e["parent"]][0].update(model="substitute"))
        self.reject(lambda e: e["effective"]["thr_fixture_child_5"][0].update(reasoningLevel="medium"))
        self.reject(lambda e: e["calls"][5].update(resolvedProvider="acp-loop-fixture"))
        self.reject(lambda e: e.update(eventsComplete=None))
        self.reject(lambda e: e["events"][e["parent"]].append(event("provider/modelFallback", 901)))
        self.reject(lambda e: e.update(threadCount=9))
        self.reject(lambda e: e["events"][e["parent"]][0]["data"]["execution"].update(permissionMode="auto"))
        self.reject(lambda e: e["events"]["thr_fixture_child_5"][0]["data"].pop("execution"))

    def test_scope_and_archive_evidence_are_required(self):
        self.reject(lambda e: e["fault"][3].update(thread=e["fault"][2]["thread"]))
        self.reject(lambda e: e["fault"][3].update(scope="beyond-scope"))
        self.reject(lambda e: e["final"].update(checkoutReleased=False))
        self.reject(lambda e: e.update(archiveArtifacts=False))
        self.reject(lambda e: e["runs"][0].update(sourceHash="wrong"))
        self.reject(lambda e: e["fault"].append({"action": "native-invocation"}))

    def test_parent_confirmation_must_precede_observer_reconciliation(self):
        self.reject(lambda e: e["events"][e["parent"]][-2]["data"]["item"].pop("aggregatedOutput"))
        self.reject(lambda e: e["events"][e["parent"]][-2]["data"]["item"].update(aggregatedOutput=json.dumps({
            "workflowId": "wfr_fixture_other", "disposition": "confirmed-archive", "checkoutReleased": True})))
        observed = valid_evidence()
        self.assertIsNotNone(parent_archive_receipt(observed["events"][observed["parent"]], observed["runs"][-1]["id"]))

    def test_terminal_blocker_is_observed_even_when_downstream_outputs_cannot_exist(self):
        observed = valid_evidence()
        observed['runs'] = observed['runs'][:1]
        observed['calls'] = observed['calls'][:2]
        observed['events'][observed['parent']] = observed['events'][observed['parent']][:8]
        observed['events'][observed['parent']][-2]['data']['item']['aggregatedOutput'] = json.dumps({
            'workflowId':observed['runs'][0]['id'],'disposition':'pending','checkoutReleased':False,
            'stockStatus':'succeeded','settlement':'Unresolved automatic retry'})
        threads=[{'id':observed['parent'],'status':'idle','queuedWork':'none','hasPendingInteraction':False,
                  'activity':{'activeBackgroundAgentCount':0,'activeBackgroundCommandCount':0,'activeWorkflowCount':0}}]
        self.assertTrue(terminal_settlement_blocker(observed,threads,True))
        self.assertFalse(terminal_settlement_blocker(observed,threads,False))
        threads[0]['status']='active'
        self.assertFalse(terminal_settlement_blocker(observed,threads,True))
        threads[0]['status']='idle'
        threads[0]['activity']['activeBackgroundCommandCount']=1
        self.assertFalse(terminal_settlement_blocker(observed,threads,True))
        observed['terminalBlocker']=True
        observed['fixtureResult']=None
        observed['archiveArtifacts']=None
        result=assess(observed)
        self.assertEqual(result['status'],'blocked')
        self.assertEqual(result['observedCause'],'loop-advance-blocked')
        self.assertIn('fixtureOutputs',result['missingEvidence'])

    def test_nonzero_advance_is_a_terminal_observed_refusal(self):
        observed=valid_evidence()
        observed['runs']=observed['runs'][:1]
        observed['calls']=observed['calls'][:2]
        events=observed['events'][observed['parent']]=observed['events'][observed['parent']][:8]
        events[-2]['data']['item']['exitCode']=1
        threads=[{'id':observed['parent'],'status':'idle','queuedWork':'none','hasPendingInteraction':False,
                  'activity':{'activeBackgroundAgentCount':0,'activeBackgroundCommandCount':0,'activeWorkflowCount':0}}]
        self.assertTrue(terminal_settlement_blocker(observed,threads,True))
        events[-2]['data']['item']['exitCode']=0
        self.assertFalse(terminal_settlement_blocker(observed,threads,True))

    def test_notice_queued_before_previous_turn_ends_still_wakes_after_yield(self):
        observed = valid_evidence()
        # Successor Revise finishes and queues its notice while its launching
        # parent turn is still active; the next turn begins only after yield.
        observed["events"][observed["parent"]][7]["createdAt"] = 145
        self.assertEqual(assess(observed)["status"], "passed", assess(observed))

    def test_verification_timing_uses_accepted_loop_timestamp(self):
        observed=valid_evidence()
        observed.pop('acceptances')
        verify=next(call for call in observed['calls'] if call['phase']=='Verify')
        verify['startedAt']=100
        receipt={'workflowId':observed['runs'][-1]['id'],'disposition':'confirmed-archive','checkoutReleased':True,
                 'latest':{'phase':'Verify','call':verify['id'],'at':175,'result':{'kind':'clean','findings':[]}}}
        observed['events'][observed['parent']][-2]['data']['item']['aggregatedOutput']=json.dumps(receipt)
        timing=verification_timing(observed)
        self.assertEqual(timing['cleanIntervalSeconds'],.075)
        self.assertEqual(timing['actionableFinding'],'absent')
        receipt['latest'].pop('at')
        observed['events'][observed['parent']][-2]['data']['item']['aggregatedOutput']=json.dumps(receipt)
        self.assertEqual(verification_timing(observed)['cleanIntervalSeconds'],'unavailable')

    def test_authenticated_steers_are_bound_to_actual_containing_turn(self):
        observed=coalesced_evidence()
        result=assess(observed)
        self.assertEqual(result['status'],'passed',result)
        self.assertEqual(result['parentTurns'],2)
        self.assertEqual([row['delivery'] for row in result['completionProof']],['wake','steer'])
        self.assertTrue(all(row['inputAccepted'] for row in result['completionProof']))
        parent_events=observed['events'][observed['parent']]
        accepted=next(row for row in parent_events if row.get('data',{}).get('clientRequestId')=='creq_fixture_notice_1')
        accepted.update(seq=161,createdAt=161)
        self.assertNotEqual(assess(observed)['status'],'passed')

    def test_unaccepted_or_unrelated_completion_cannot_authorize_advance(self):
        for replacement in (None,'creq_fixture_unrelated'):
            observed=coalesced_evidence()
            incoming=next(row for row in observed['events'][observed['parent']]
                          if row.get('data',{}).get('clientRequestId')=='creq_fixture_notice_1')
            incoming['data']['clientRequestId']=replacement
            self.assertNotEqual(assess(observed)['status'],'passed')


class BoundaryTests(unittest.TestCase):
    def test_durable_acceptance_read_binds_existing_stock_identity_without_reconciliation(self):
        observed=valid_evidence()
        witness=observed['acceptances']['fixture-call-5']
        context=witness['context']
        entry={'attempt':context['attempt'],'call':context['call'],'full':context['fingerprint'],'result':context['result']}
        record={'id':context['handoff'],'evidence':{'Verify':entry},'latest':{
            **entry,'phase':'Verify','fingerprint':context['fingerprint'],'child':context['worker'],'at':witness['acceptedAt']}}
        with tempfile.TemporaryDirectory() as root:
            root=Path(root)
            path=root/'instance/plugins/openspec-loop/data.db'
            path.parent.mkdir(parents=True)
            with sqlite3.connect(path) as db:
                db.execute('CREATE TABLE workflow_handoffs(body TEXT)')
                db.execute('INSERT INTO workflow_handoffs(body) VALUES (?)',(json.dumps(record),))
            evidence={**observed,'acceptances':{}}
            captured=capture_acceptances(SimpleNamespace(root=root),evidence)
            self.assertEqual(captured['fixture-call-5']['context'],context)
            self.assertEqual(captured['fixture-call-5']['acceptedAt'],witness['acceptedAt'])
            record['evidence']['Verify']['attempt']='fixture-other'
            record['latest']['attempt']='fixture-other'
            with sqlite3.connect(path) as db:
                db.execute('UPDATE workflow_handoffs SET body=?',(json.dumps(record),))
            self.assertEqual(capture_acceptances(SimpleNamespace(root=root),evidence),{})

    def test_permission_compatibility_is_required_for_every_role(self):
        rows = [{"id": provider, "available": True, "capabilities": {"permissionModes": ["accept-edits", "full"]}}
                for provider in set(ROLE_PROVIDERS.values())]
        instance = SimpleNamespace(machine={"id": "fixture-machine"}, bb=lambda *a: rows)
        self.assertTrue(permission_compatibility(instance)["compatible"])
        rows[0]["capabilities"]["permissionModes"] = ["full"]
        self.assertFalse(permission_compatibility(instance)["compatible"])

    def test_incompatible_mode_blocks_before_paid_parent_preparation(self):
        with tempfile.TemporaryDirectory() as root:
            calls = []
            def bb(*args):
                calls.append(args)
                return [{"id": provider, "available": True, "capabilities": {"permissionModes": ["full"]}}
                        for provider in set(ROLE_PROVIDERS.values())]
            instance = SimpleNamespace(root=Path(root), checkout=Path(root), machine={"id": "fixture-machine"}, bb=bb)
            with patch("bb_live_revision.preflight", return_value=None), patch("bb_live_revision.prepare", return_value="fixture-source"):
                report = {}
                run_live_revision(instance, report)
            self.assertEqual(report["status"], "blocked")
            self.assertEqual(report["live"]["paidLaunches"], 0)
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0][:2], ("provider", "list"))

    def test_no_native_login_context_blocks_without_preparing_or_launching(self):
        with tempfile.TemporaryDirectory() as root:
            instance = SimpleNamespace(env={}, root=Path(root), checkout=Path(root))
            with patch("bb_live_revision.prepare") as setup:
                report = {}
                run_live_revision(instance, report)
            self.assertEqual(report["status"], "blocked")
            self.assertEqual(report["live"]["paidLaunches"], 0)
            setup.assert_not_called()
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_assignment_is_a_realistic_delivery_request_without_coaching(self):
        text = assignment()
        self.assertIn("installed openspec-loop skill", text)
        self.assertIn("show-greeting", text)
        self.assertIn("through native archive", text)
        for internal in ("advance", "receipt", "END YOUR TURN", "limit", "gpt-6", "fixture", "json"):
            self.assertNotIn(internal, text)

    def test_driver_only_sends_initial_assignment_and_teardown_controls(self):
        self._run_driver()

    def test_driver_resamples_stock_counter_before_classifying_correction(self):
        report = self._run_driver(stale_reads=1)
        self.assertEqual(report['live']['stockCorrectionProofResamples'], 1)
        self.assertEqual(report['live']['interventions']['expectedStockCorrectionCount'], 1)
        self.assertEqual(report['live']['interventions']['count'], 0)

    def test_driver_keeps_unprovable_correction_unknown_after_bounded_resampling(self):
        report = self._run_driver(stale_reads=100, expected_status='inconclusive')
        self.assertEqual(report['live']['stockCorrectionProofResamples'], 3)
        self.assertEqual(report['live']['interventions']['count'], 'unknown')
        self.assertEqual(report['live']['interventions']['knownHumanCount'], 0)

    def _run_driver(self, stale_reads=0, expected_status='passed'):
        observed = coalesced_evidence()
        receipt=observed['calls'][5]['result']
        observed['events']['thr_fixture_child_5'][2:2]=[
            event('item/completed',417,item={'type':'toolCall','tool':'openspec_loop_phase','arguments':{'action':'result'},'result':{'workflowResult':receipt}}),
            event('item/completed',418,item={'type':'toolCall','tool':'bb_workflow_result','arguments':{'value':receipt},'result':{'accepted':True}})]
        if stale_reads:
            from test_bb_stock_corrections import TEXT
            worker = 'thr_fixture_child_5'
            call = next(call for call in observed['calls'] if call['childThreadId'] == worker)
            # The native Verify worker runs inside the successor, after its Revise, Review and Apply and before Archive.
            call.update(source='live', repairAttempts=1, providerRetryAttempts=0, startedAt=110.55, finishedAt=126)
            observed['runs'][1]['finishedAt'] = 129
            for run in observed['runs']:
                run.update(projectId='fixture-project', environmentId='fixture-environment')
            mode = {'permissionMode': PERMISSION_MODE}
            observed['events'][worker] = [
                event('client/turn/requested',111,requestId='creq_fixture_first_verify',source='spawn',
                      originPluginId='workflows',target={'kind':'thread-start'},execution=mode),
                event('turn/started',112,'turn-fixture-verify-first'),
                event('turn/input/accepted',113,'turn-fixture-verify-first',clientRequestId='creq_fixture_first_verify'),
                event('item/completed',114,item={'type':'toolCall','tool':'openspec_loop_phase',
                      'arguments':{'action':'result'},'result':{'workflowResult':receipt}}),
                event('turn/completed',119,'turn-fixture-verify-first',status='completed'),
                event('client/turn/requested',120,requestId='creq_fixture_verify_fix',source='tell',
                      originPluginId='workflows',initiator='user',target={'kind':'new-turn'},
                      input=[{'type':'text','text':TEXT}],execution=mode),
                event('turn/started',121,'turn-fixture-verify-second'),
                event('turn/input/accepted',122,'turn-fixture-verify-second',clientRequestId='creq_fixture_verify_fix'),
                event('item/completed',123,item={'type':'toolCall','tool':'bb_workflow_result',
                      'arguments':{'value':receipt},'result':{'accepted':True}}),
                event('turn/completed',127,'turn-fixture-verify-second',status='completed')]
            observed['effective'][worker] = [CHILD.copy(), CHILD.copy()]
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            archive = root / "openspec/changes/archive/fixture-show-greeting"
            for name in (".openspec.yaml", "proposal.md", "design.md", "tasks.md", "specs/greeting/spec.md"):
                path = archive / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            canonical = root / "openspec/specs/greeting/spec.md"
            canonical.parent.mkdir(parents=True)
            from bb_trial import FIXTURE
            canonical.write_text((FIXTURE / "openspec/specs/greeting/spec.md").read_text() + "\n" +
                                 (FIXTURE / "openspec/changes/show-greeting/specs/greeting/spec.md").read_text())
            observed["final"]["outcome"]["archive"] = str(archive)
            calls = []
            sent=False
            def bb(*args, **kwargs):
                nonlocal sent
                calls.append(args)
                if args[:2] == ("environment", "create"):
                    return {"id": "fixture-environment"}
                if args[:2] == ("provider", "list"):
                    return [{"id": provider, "available": True, "capabilities": {"permissionModes": [PERMISSION_MODE]}}
                            for provider in set(ROLE_PROVIDERS.values())]
                if args[:2] == ("plugin", "list"):
                    return {'plugins':[{'id':'provider-retry','enabled':True,'status':'running','version':'fixture'}]}
                if args[:2] == ("thread", "spawn"):
                    return {"id": observed["parent"]}
                if args[:3] == ("thread", "queue", "list"):
                    return [] if sent else [{"id": "fixture-assignment"}]
                if args[:3] == ("thread", "queue", "send"):
                    sent=True
                    return {}
                if args[:2] == ("workflows", "list"):
                    return observed["runs"]
                if args[:2] == ("thread", "list"):
                    return [{"id": thread,'status':'idle','queuedWork':'none','hasPendingInteraction':False,
                             'originPluginId':'workflows','lifecycleOwnerThreadId':observed['parent'],
                             'projectId':'fixture-project','environmentId':'fixture-environment',
                             'activity':{'activeBackgroundAgentCount':0,'activeBackgroundCommandCount':0,'activeWorkflowCount':0}}
                            for thread in observed["events"]]
                if args[:2] == ("openspec-loop", "status"):
                    return observed["final"]
                return {}
            verify_reads = 0
            def history(run_id, **kwargs):
                nonlocal verify_reads
                rows = [dict(type='run', **next(run for run in observed['runs'] if run['id'] == run_id)),
                        *[dict(type='call', **call) for call in observed['calls'] if call['runId'] == run_id]]
                if stale_reads and run_id == observed['runs'][1]['id']:
                    verify_reads += 1
                    if verify_reads <= stale_reads:
                        next(row for row in rows if row.get('phase') == 'Verify')['repairAttempts'] = 0
                return rows
            instance = SimpleNamespace(root=root, checkout=root, project_id="fixture-project", machine={"id": "fixture-machine"},
                bb=bb, thread_events=lambda t: observed["events"][t], history=history)
            with patch("bb_live_revision.preflight", return_value=None), patch("bb_live_revision.prepare", return_value="fixture-source"), patch(
                "bb_live_revision.effective_selections", side_effect=lambda i, t, e: observed["effective"][t]), patch(
                "bb_trial.fixture_events", return_value=observed["fault"]), patch("bb_trial.greeting_outputs", return_value={}), patch(
                "bb_live_revision.capture_acceptances",return_value=observed['acceptances']):
                report = {}
                run_live_revision(instance, report, timeout=3)
            self.assertEqual(report["status"], expected_status)
            self.assertEqual(sum(c[:3] == ("thread", "queue", "send") for c in calls), 1)
            self.assertFalse(any(c[:2] in (("thread", "tell"), ("thread", "retry"), ("workflows", "run"),
                                         ("openspec-loop", "advance"), ("openspec-loop", "resume")) for c in calls))
            self.assertEqual(sum(c[:2] == ("thread", "stop") for c in calls), 8)
            self.assertEqual(sum(c[:2] == ("workflows", "stop") for c in calls), 2)
            self.assertEqual(sum(c[:2] == ("openspec-loop", "status") for c in calls), 1)
            self.assertIn(("plugin", "enable", "provider-retry"), calls)
            self.assertNotIn(("plugin", "disable", "provider-retry"), calls)
            return report
