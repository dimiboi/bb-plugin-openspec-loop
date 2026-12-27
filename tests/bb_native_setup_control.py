"""Unpaid paired control for native-driver setup and provider retry settlement.

Every actual thread uses deterministic ACP, including the parent and Verify.
The native driver limits, permission mode, controlled failure and phase setup
are retained. A labeled fixture owner input answers the revision and requests
resume after the gate is observed. Completion notices come from BB.
"""
import json
import time

from bb_live_probe import classify_interventions, preflight
from bb_live_revision import (FIXTURE_SELECTION, PERMISSION_MODE, _rpc, prepare,
                              capture_acceptances, native_phase_rows, outcome_audit, canonical_digest)
from bb_scripted_revision import _handoff_record, saved_acceptance, saved_verify_checks
from bb_trial import fixture_events, greeting_outputs


def run_control(instance, report, timeout=120, retry_enabled=True):
    report['scenario'] = 'unpaid-native-setup-retry-' + ('enabled' if retry_enabled else 'disabled')
    control = report['control'] = {'paidModelCalls': 0, 'retryEnabled': retry_enabled,
        'permissionMode': PERMISSION_MODE, 'assertions': {}, 'differencesFromNative': [
            'Deterministic ACP parent replaces native Codex parent.',
            'Deterministic ACP Verify replaces native Codex Verify.',
            'Deterministic parent receives its protocol token instead of a natural-language request.']}
    def check(name, value):
        control['assertions'][name] = bool(value)
        assert value, name
    auth = {}
    check('nativeCatalogStillAvailable', preflight(instance, diagnostics=auth) is None)
    prepare(instance)
    _rpc(instance, 'savePreferences', {'projectId': instance.project_id, 'phases': ['Verify'],
                                     'selection': FIXTURE_SELECTION})
    instance.bb('plugin','enable' if retry_enabled else 'disable','provider-retry')
    from bb_scripted_delivery import ScriptedDelivery, fixture_notice_ids
    driver = ScriptedDelivery(instance, report, timeout, fixture_events)
    parent = instance.bb('thread','spawn','--project',instance.project_id,'--environment',str(instance.checkout),
        '--machine',instance.machine['id'],'--provider','acp-loop-fixture','--model','fixture',
        '--reasoning-level','medium','--permission-mode',PERMISSION_MODE,'--prompt','LOOP_FIXTURE_START')
    parent = parent.get('thread',parent)['id']
    instance.trial_parent = driver.parent = parent
    ctx = {'BB_THREAD_ID': parent}
    deadline = time.monotonic() + min(timeout,120)
    final, gate, refusal = None, None, None
    children = set()
    try:
        while time.monotonic() < deadline:
            parent_events = instance.thread_events(parent)
            barrier = instance.root/'pause-first'
            if barrier.exists() and any(e.get('type')=='turn/completed' for e in parent_events):
                barrier.unlink()
            rows = fixture_events(instance.root)
            reports = [r for r in rows if r.get('action')=='parent-report']
            if not gate:
                gate = next((r for r in reports if not r.get('injected')
                    and r.get('decision', {}).get('planRevision') is True), None)
                if gate:
                    decision = gate['decision']
                    observed_runs = instance.loop_attempts(parent)
                    check('unansweredOwnerDecisionHoldsCheckout', decision.get('kind') == 'scope'
                          and not decision.get('answer') and gate.get('checkoutReleased') is False
                          and len(observed_runs) == 2 and gate['runId'] == gate['notification']
                          and not any(r.get('action') == 'native-invocation' or
                              (r.get('action') == 'cleared' and r.get('stage') in ('Revise','Verify','Archive')) for r in rows))
                    target = dict(handoff=gate['handoff'], runId=gate['runId'],
                                  attempt=gate['attempt'], decision=decision['id'])
                    driver.arm()
                    instance.bb('thread','tell',parent,
                                'LOOP_FIXTURE_SCOPE_REPLY ' + json.dumps(target),context=ctx)
            final = next((r for r in reports if r.get('disposition')=='confirmed-archive'
                          and r.get('checkoutReleased') is True), None)
            failures = [r for r in rows if r.get('action') in ('error', 'owner-failure')]
            if failures:
                refusal = next((r for r in failures if r.get('thread') == parent
                    and r.get('action') == 'owner-failure' and r.get('stage') == 'resume'
                    and r.get('answerRecorded') is True), None)
                if not retry_enabled and refusal and len(failures) == 1:
                    break
                raise AssertionError('fixture-worker-error')
            if final:
                break
            time.sleep(.2)
        check('observedExpectedTerminalParentReport', bool(gate and (final if retry_enabled else refusal and not final)))
        instance.bb('thread','wait',parent,'--status','idle','--timeout','15s',context=ctx)
        runs, calls = native_phase_rows(instance, parent)
        children.update(c['childThreadId'] for c in calls if c.get('childThreadId'))
        events = {parent: instance.thread_events(parent), **{child: instance.thread_events(child) for child in children}}
        check('allCallsDeterministic', all(c.get('resolvedProvider')=='acp-loop-fixture' for c in calls))
        check('noActualProviderRetryRequests', not any(e.get('data',{}).get('retryOfRequestId') is not None
            for rows in events.values() for e in rows if e.get('type')=='client/turn/requested'))
        check('allAppliedModesMatch', all(e.get('data',{}).get('execution',{}).get('permissionMode')==PERMISSION_MODE
            for rows in events.values() for e in rows if e.get('type')=='client/turn/requested'))
        inputs = [e for e in events[parent] if e.get('type') == 'client/turn/requested'
                  and any(part.get('text', '').startswith('LOOP_FIXTURE_SCOPE_REPLY ') for part in e.get('data', {}).get('input', []))]
        check('oneExplicitOwnerInput', len(inputs) == 1)
        check('zeroUnplannedInterventions', classify_interventions(
            {**events, parent: [e for e in events[parent] if e not in inputs]}, parent=parent,
            scripted_notice_ids=fixture_notice_ids(events[parent], [run['id'] for run in runs]))['count'] == 0)
        control['scriptedOwnerAnswerInputs'] = len(inputs)
        observations = fixture_events(instance.root)
        accepted = [r for r in observations if r.get('action')=='accepted-revision']
        dropped = [r for r in observations if r.get('action')=='response-dropped-after-acceptance']
        check('oneAcceptedLostResponse', len(accepted)==len(dropped)==1 and accepted[0]['thread']==dropped[0]['thread'])
        answers = [r for r in observations if r.get('action') == 'owner-decision-answered']
        check('ownerAnsweredBeforeResume', len(answers) == 1 and answers[0]['decision'] == gate['decision']['id']
              and answers[0]['runId'] == gate['runId'])
        control['deniedApplyRetries'] = sum(r.get('action') == 'revision-retry-denied' for r in observations)
        failed = next(c for c in calls if c.get('phase')=='Apply' and c.get('status')=='failed')
        failed_events = events[failed['childThreadId']]
        request_ids = {e['data']['requestId'] for e in failed_events if e.get('type')=='client/turn/requested'}
        check('exactlyOneFailedWorkerRequest', len(request_ids) == 1)
        path = instance.root/'retry-decision-input.json'
        path.write_text(json.dumps({'threadId':failed['childThreadId']}))
        try:
            decision = instance.bb('plugin','rpc','call','provider-retry','decision.get','--input-file',str(path))
            decision_available = True
        except RuntimeError as error:
            check('disabledRpcIsExplicitlyUnavailable', not retry_enabled and 'plugin_not_running' in str(error))
            decision, decision_available = {}, False
        control['retryDecision'] = {'available':decision_available,
            'exactFailedRequest': decision.get('requestId') in request_ids,
            'kind':decision.get('decision',{}).get('kind')}
        inventory = instance.bb('plugin','list')
        inventory = inventory.get('plugins',inventory) if isinstance(inventory,dict) else inventory
        plugin = next(p for p in inventory if p['id']=='provider-retry')
        control['retryPlugin'] = {k:plugin.get(k) for k in ('enabled','status','version')}
        queues = [instance.bb('thread','queue','list',child) for child in children]
        check('allWorkerQueuesEmpty', all(not q if isinstance(q,list) else not q.get('messages',q.get('items',[])) for q in queues))
        ordered_runs = runs
        phase_order = ['Review','Apply','Revise','Review','Apply','Verify','Archive'] if retry_enabled else ['Review','Apply']
        call_counts = [sum(c.get('runId') == r['id'] for c in calls) for r in ordered_runs]
        check('oneLiveCallPerPhaseRun', len(runs) == len(call_counts) == len(phase_order)
              and call_counts == [1] * len(phase_order)
              and [c.get('phase') for c in calls] == phase_order
              and all(c.get('source') == 'live' and run.get('args', {}).get('entry') == stage.lower()
                      and run.get('resumedFromRunId') == (ordered_runs[i-1]['id'] if i else None)
                      for i, (run, c, stage) in enumerate(zip(ordered_runs, calls, phase_order))))
        record = _handoff_record(instance, ordered_runs[0]['args']['handoff'])
        witnessed = {'parent': parent, 'calls': calls, 'runs': ordered_runs}
        witnessed['acceptances'] = capture_acceptances(instance, witnessed)
        outcomes = outcome_audit(witnessed)
        control.update(executionCount=len(runs), workerCalls=len(calls), phaseOrder=phase_order,
            workerCallsByRun=call_counts, disposition=(final or gate).get('disposition'),
            checkoutReleased=(final or gate).get('checkoutReleased'), savedOutcomes=outcomes,
            nativeArchiveInvocations=sum(r.get('action')=='native-invocation' for r in observations))
        check('savedOutcomesMatchLiveCalls', [row['destination'] for row in outcomes] ==
              (['next', 'escalate', 'next', 'next', 'next', 'next'] if retry_enabled else ['next', 'escalate'])
              and all(row['identityCorrelated'] for row in outcomes))
        saved_apply = witnessed['acceptances'][failed['id']]
        check('savedApplyDecisionMatchesOwnerAnswer', saved_apply['revision']['id'] == answers[0]['decision']
              and saved_apply['requested']['planRevision'] is True and failed.get('result') is None
              and accepted[0]['runId'] == failed['runId'] and accepted[0]['thread'] == failed['childThreadId']
              and observations.index(accepted[0]) < observations.index(dropped[0]))
        if retry_enabled:
            check('exactPositiveDecline', decision_available and decision.get('requestId') in request_ids
                  and decision.get('decision',{}).get('kind')=='decline')
            revise = ordered_runs[2]
            check('resumeCarriesOwnerAnswer', [a['id'] for a in revise['args'].get('answers', [])] == [answers[0]['decision']])
            revised = next(r for r in observations if r.get('action') == 'plan-revised')
            review = next(r for r in observations if r.get('action') == 'scope-reviewed' and r.get('runId') == ordered_runs[3]['id'])
            check('freshIndependentReviewAfterRevision', observations.index(answers[0]) < observations.index(revised)
                  < observations.index(review) and revised['thread'] != review['thread'] and review['destination'] == 'next')
            check('archiveConfirmedReleased', final['runId'] == final['notification'] == ordered_runs[-1]['id']
                  and final['disposition']=='confirmed-archive' and final['checkoutReleased'] is True)
            check('oneNativeArchive', control['nativeArchiveInvocations']==1)
            verify = saved_acceptance(record, calls[-2]["attemptEvidence"])
            check('allAcceptedVerifyChecksPreserved', saved_verify_checks(record, verify, final['outcome']))
            control['finalVerifyChecksSha256']=canonical_digest(final['outcome']['checks'])
            greeting_outputs(instance.checkout)
            check('bothGreetingModes',True)
        else:
            check('explicitResumeBlockedByMissingDecline', not decision_available
                  and failed["attemptEvidence"]["completion"].get("requestId") in request_ids)
            check('noRevisionSuccessorAndClaimHeld', len(runs) == 2 and runs[-1]['id'] == gate['runId']
                  and not record.get('closed') and gate['checkoutReleased'] is False)
            check('noArchive',control['nativeArchiveInvocations']==0)
        report['status']='passed'
    finally:
        for thread in [parent,*children]:
            try: instance.bb('thread','stop',thread)
            except Exception: pass
