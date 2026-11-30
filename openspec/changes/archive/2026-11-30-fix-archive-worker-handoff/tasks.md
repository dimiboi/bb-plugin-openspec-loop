# Tasks

## 1. Archive phase response

- [x] 1.1 Return one structured `nextAction` at Archive begin in `src/loop.ts` after existing clearance checks. Test the fresh and recorded-intent response shapes, including the installed foreground helper instruction and exact handoff and attempt on the fresh path.
- [x] 1.2 Return the corrective helper action and reason on a cleared fresh `observe`. Verify the response leaves the persisted handoff, holds and workspace identical, invokes no native command and preserves the same call's clearance. Check that a stale or uncleared caller still receives no authority.

## 2. Worker instructions and fixture

- [x] 2.1 Align the generated Archive prompt and packaged `skills/openspec-loop/SKILL.md` with the action contract. Check generated prompts for direct stock result submission after Archive observation and ordinary Loop result submission for the other phases.
- [x] 2.2 Drive the Archive fixture from `nextAction` and the supplied helper arguments. Exercise both action variants and check its stock verdict mapping for a confirmed archive with checks and a blocked inspection with the report.

## 3. Candidate integration evidence

- [x] 3.1 Extend the fresh stock case to issue an early observation and follow the correction in the same worker. Assert the corrective reason, zero prior native invocations, exactly one live native invocation at completion, and agreement between stock verdict, persisted confirmation, path, checks, spec inventory and released hold.
- [x] 3.2 Extend lost-response recovery on the same candidate build. Assert a worker cleared with the recorded intent follows only `observe`, launches no helper, and reports the confirmed outcome with zero additional native writes. Check that unsettled execution still prevents confirmation and the existing content and mode inspection cases retain their holds.
- [x] 3.3 Record the candidate revision or source digest and run `npm run typecheck`, `npm test` and `npm run test:stock` against those sources. Verify fresh and recovery evidence comes from handoffs created on that candidate in isolated BB data.

## Workflow follow-up

- After independent Verify clears the completed implementation, run the verified native archive for `fix-archive-worker-handoff` and report its confirmed path and checks. Existing held runs remain under their original ownership.
