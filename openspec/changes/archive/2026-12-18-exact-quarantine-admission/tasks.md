## 1. Path independence

- [x] 1.1 Add failing regressions in `tests/workflow.test.ts` with a quarantined `closeFixture` handoff:
  - a start whose checkout is `/fixture/..linked`, with planning root `/store-b` and its change directory beneath it, is refused;
  - a start with checkout `/work-b` and planning root `/fixture/..linked`, with the change directory beneath it, is refused;
  - starts whose identity fields are a single space, or relative, are refused.
  
  Each refusal makes zero dispatches, and a genuinely disjoint workspace is still admitted. Confirm the refused cases fail on the current code.
- [x] 1.2 Implement design Decision 1 and make 1.1 pass.

## 2. Exact promoted prepare replay

- [x] 2.1 Add a failing regression. A prepared and started request is quarantined, then an unrelated disjoint preparation with another brief is made. An exact prepare replay of the original request and brief returns the quarantined handoff, and the unrelated preparation is unchanged. A mismatched brief for the unrelated preparation is still refused. Confirm it fails on the current code.
- [x] 2.2 Implement design Decision 2 and make 2.1 pass.

## 3. Verification

- [x] 3.1 Run `npm test`, `npm run typecheck`, the docs test and `openspec validate exact-quarantine-admission --strict`. Prepare concise evidence and checks once and forward the accepted verdict object verbatim.
