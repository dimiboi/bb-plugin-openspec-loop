"""Unpaid paired control for native-driver setup and stock retry settlement.

Every actual thread uses deterministic ACP, including the parent and Verify.
The native driver limits, permission mode, controlled failure and phase setup
are retained. No synthetic completion notice or owner message is sent.
"""
import json
import sqlite3
import time

from bb_live_probe import classify_interventions, preflight
from bb_live_revision import (FIXTURE_SELECTION, PERMISSION_MODE, _rpc, prepare,
                              capture_acceptances, acknowledgement_audit, canonical_digest)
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
    if retry_enabled:
        (instance.root/'mcp-phase-forward').touch()
    opened_hold = instance.root/'hold-opened-correction'
    if retry_enabled:
        opened_hold.touch()
    _rpc(instance, 'savePreferences', {'projectId': instance.project_id, 'phases': ['Verify'],
                                     'selection': FIXTURE_SELECTION})
    for key, value in (('maxActiveRuns',1), ('maxAgentCalls',7), ('maxConcurrentAgents',1), ('totalRunTimeoutMs',300000)):
        instance.bb('plugin','config','workflows','set',key,str(value))
    instance.bb('plugin','enable' if retry_enabled else 'disable','provider-retry')
    parent = instance.bb('thread','spawn','--project',instance.project_id,'--environment',str(instance.checkout),
        '--machine',instance.machine['id'],'--provider','acp-loop-fixture','--model','fixture',
        '--reasoning-level','medium','--permission-mode',PERMISSION_MODE,'--prompt','LOOP_FIXTURE_START')
    parent = parent.get('thread',parent)['id']
    ctx = {'BB_THREAD_ID': parent}
    deadline = time.monotonic() + min(timeout,120)
    final = None
    known_runs, children = set(), set()
    try:
        while time.monotonic() < deadline:
            parent_events = instance.thread_events(parent)
            barrier = instance.root/'pause-first'
            if barrier.exists() and any(e.get('type')=='turn/completed' for e in parent_events):
                barrier.unlink()
            rows = fixture_events(instance.root)
            denied = next((row for row in rows if row.get('action')=='opened-before-correction-denied'),None)
            if retry_enabled and denied and opened_hold.exists():
                path=instance.root/'instance/plugins/openspec-loop/data.db'
                with sqlite3.connect(path.as_uri()+'?mode=ro',uri=True) as db:
                    records=[json.loads(row[0]) for row in db.execute('SELECT body FROM workflow_handoffs')]
                record=next(record for record in records if record.get('clearance',{}).get('child')==denied['thread'])
                clearance=record['clearance']
                control['beforeOpenedCorrection']={
                    'verifyClearanceBound':clearance.get('phase')=='Verify',
                    'skillOpened':clearance.get('opened') is True,
                    'currentCallHasAcceptedResult':record.get('latest',{}).get('call')==clearance.get('call'),
                    'currentCallHasDurableVerifyEvidence':record.get('evidence',{}).get('Verify',{}).get('call')==clearance.get('call'),
                    'currentCallHasContinuationAcceptance':any(witness.get('call')==clearance.get('call') for witness in record.get('continuation',{}).get('accepted',[]))}
                state=control['beforeOpenedCorrection']
                check('noVerifyAcceptanceBeforeOpenedCorrection',state['verifyClearanceBound'] and not any(
                    value for key,value in state.items() if key!='verifyClearanceBound'))
                opened_hold.unlink()
            reports = [r for r in rows if r.get('action')=='parent-report']
            final = (next((r for r in reversed(reports) if
                r.get('disposition')=='confirmed-archive' and r.get('checkoutReleased') is True),None) if retry_enabled else
                next((r for r in reversed(reports) if r.get('settlement') and not r.get('settling')),None))
            if final:
                break
            if any(r.get('action')=='error' for r in rows):
                raise AssertionError('fixture-worker-error')
            time.sleep(.2)
        check('observedExpectedTerminalParentReport', final is not None)
        instance.bb('thread','wait',parent,'--status','idle','--timeout','15s',context=ctx)
        runs = instance.bb('workflows','list','--limit','20',context=ctx)
        history = []
        for run in sorted(runs,key=lambda r:r.get('createdAt',0)):
            known_runs.add(run['id'])
            history.extend(instance.history(run['id'],ctx))
        calls = [r for r in history if r.get('type')=='call']
        children.update(c['childThreadId'] for c in calls if c.get('childThreadId'))
        events = {parent: instance.thread_events(parent), **{child: instance.thread_events(child) for child in children}}
        check('allCallsDeterministic', all(c.get('resolvedProvider')=='acp-loop-fixture' for c in calls))
        check('noActualProviderRetryCalls', all(c.get('providerRetryAttempts')==0 for c in calls))
        check('noActualProviderRetryRequests', not any(e.get('data',{}).get('retryOfRequestId') is not None
            for rows in events.values() for e in rows if e.get('type')=='client/turn/requested'))
        check('allAppliedModesMatch', all(e.get('data',{}).get('execution',{}).get('permissionMode')==PERMISSION_MODE
            for rows in events.values() for e in rows if e.get('type')=='client/turn/requested'))
        check('zeroInterventions', classify_interventions(events)['count']==0)
        observations = fixture_events(instance.root)
        accepted = [r for r in observations if r.get('action')=='accepted-revision']
        dropped = [r for r in observations if r.get('action')=='response-dropped-before-stock']
        check('oneAcceptedLostResponse', len(accepted)==len(dropped)==1 and accepted[0]['thread']==dropped[0]['thread'])
        check('oneDeniedStockRetry', sum(r.get('action')=='revision-retry-denied' for r in observations)==1)
        failed = next(c for c in calls if c.get('phase')=='Apply' and c.get('status')=='failed')
        failed_events = events[failed['childThreadId']]
        request_ids = {e['data']['requestId'] for e in failed_events if e.get('type')=='client/turn/requested'}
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
        control.update(stockRuns=len(runs), stockCalls=len(calls), phaseOrder=[c.get('phase') for c in calls],
            stockCallsByRun=[sum(c.get('runId')==r['id'] for c in calls) for r in sorted(runs,key=lambda r:r.get('createdAt',0))],
            disposition=final.get('disposition'), checkoutReleased=final.get('checkoutReleased'),
            nativeArchiveInvocations=sum(r.get('action')=='native-invocation' for r in observations))
        if retry_enabled:
            check('exactPositiveDecline', decision_available and decision.get('requestId') in request_ids
                  and decision.get('decision',{}).get('kind')=='decline')
            check('sixRunsEightCalls', len(runs)==6 and len(calls)==8)
            check('archiveConfirmedReleased', final['disposition']=='confirmed-archive' and final['checkoutReleased'] is True)
            check('oneNativeArchive', control['nativeArchiveInvocations']==1)
            witnessed={'calls':calls,'runs':[row for row in history if row.get('type')=='run']}
            witnessed['acceptances']=capture_acceptances(instance,witnessed)
            acks=acknowledgement_audit(witnessed)
            control['acknowledgements']=acks
            check('fourExactSavedAcceptanceAcks',len(acks)==4 and all(row['identityCorrelated'] and row['stockAckMatchesFullAcceptance'] for row in acks))
            verify=next(row for row in acks if row['phase']=='Verify')
            check('sevenAcceptedVerifyChecks',verify['acceptedCheckCount']==7)
            accepted_verify=next(value['context']['result'] for value in witnessed['acceptances'].values() if value['context']['phase']=='Verify')
            check('finalArtifactPreservesAllVerifyChecks',final.get('outcome',{}).get('checks')==accepted_verify.get('checks'))
            control['finalVerifyChecksSha256']=canonical_digest(final['outcome']['checks'])
            greeting_outputs(instance.checkout)
            check('bothGreetingModes',True)
            omitted=[row for row in observations if row.get('action')=='opened-missing-digest']
            refused=[row for row in observations if row.get('action')=='opened-before-correction-denied']
            corrected=[row for row in observations if row.get('action')=='opened-corrected']
            verify_calls=[call for call in calls if call.get('phase')=='Verify']
            check('missingDigestCorrectedInSameWorker',len(omitted)==len(refused)==len(corrected)==len(verify_calls)==1
                and omitted[0]['thread']==refused[0]['thread']==corrected[0]['thread']==verify_calls[0]['childThreadId']
                and corrected[0].get('accepted') is True)
            correction=omitted[0].get('correction',{})
            check('explicitMissingDigestCorrection',correction.get('accepted') is False
                and 'workflowResult' not in correction and correction.get('correction',{}).get('action')=='opened'
                and correction.get('correction',{}).get('missing')==['digest'])
            control['sameWorkerOpenedCorrection']={'missingField':'digest','verifyStockCalls':1,
                'sameWorker':True,'acceptedAfterCorrection':True}
            if retry_enabled:
                envelopes=[row for row in observations if row.get('action')=='phase-result-envelope']
                issued=[row for row in observations if row.get('action')=='mcp-phase-receipt-issued']
                submitted=[row for row in observations if row.get('action')=='mcp-phase-receipt-submitted']
                check('actualMcpTextEnvelopeParsed',len(envelopes)==1 and envelopes[0].get('parsedFromText') is True
                    and 'content' in envelopes[0].get('outerKeys',[]))
                check('sameBridgeExactSingletonReceiptSubmitted',len(issued)==len(submitted)==1
                    and issued[0]['value']==submitted[0]['value']=={'receipt':verify['stockReceipt']}
                    and set(issued[0]['value'])=={'receipt'} and submitted[0].get('accepted') is True
                    and envelopes[0]['thread']==issued[0]['thread']==submitted[0]['thread']==verify_calls[0]['childThreadId'])
                control['mcpPhaseForwarding']={'parsedFromText':True,'outerKeys':envelopes[0]['outerKeys'],
                    'issued':issued[0]['value'],'submitted':submitted[0]['value'],'accepted':True,'sameStockWorker':True}
        else:
            check('sameMissingDeclineBlocker', not decision_available and 'Unresolved automatic retry' in str(final.get('settlement')))
            check('noSuccessorAndClaimHeld', len(runs)==1 and len(calls)==3 and final['checkoutReleased'] is False)
            check('noArchive',control['nativeArchiveInvocations']==0)
        report['status']='passed'
    finally:
        opened_hold.unlink(missing_ok=True)
        for run in known_runs:
            try: instance.bb('workflows','stop',run,context=ctx)
            except Exception: pass
        for thread in [parent,*children]:
            try: instance.bb('thread','stop',thread)
            except Exception: pass
