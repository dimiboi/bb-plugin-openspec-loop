## 1. Admission beside a quarantine

- [x] 1.1 Add failing regressions in `tests/workflow.test.ts`. A parent with a quarantined handoff starts and prepares an unrelated change in a disjoint worktree: refused today. Each of these refuses: the same checkout, a symlink alias of it, a nested or shared change directory or planning root, and missing workspace identity. An exact replay returns the quarantined handoff. An unrelated start through the real `start` entry point, which runs the identity-less replay probe first, is admitted in a disjoint worktree and refused without full identity. Two concurrent unrelated starts admit one. A second unrelated start while the first is active is refused. Confirm the admitted cases fail on the current code.
- [x] 1.2 Implement design Decision 1 in `existing`, `create` and `prepare` and make 1.1 pass, with every existing admission and replay test unchanged.

## 2. Multiple open records

- [x] 2.1 Add failing regressions. Untargeted status with two open records lists both, and so does a quarantined handoff beside an active preparation, with the preparation marked, each with zero stock reads, host calls or dispatches. The preparation case runs through the CLI's untargeted composition (`preparationStatus(owner) ?? status(owner)`), not only `status(owner)`, and an owner with only a preparation still gets the single preparation report. Targeted status rechecks only its record. A failed advance with an unknown run quarantines nothing when it cannot name the record exactly. Resume of a quarantined handoff with restored proof is refused while the same parent has an active delivery or preparation, and the refusal names it. The resume succeeds after that closes.
- [x] 2.2 Implement design Decisions 2–4 and make 2.1 pass.

## 3. Docs and verification

- [x] 3.1 Update `docs/guides/close-out.md` with inspection, quarantine and rollback limits and same-parent admission. Update `docs/reference/status.md` and `docs/reference/cli.md` for the untargeted status list. Verify the documented commands against the harness.
- [x] 3.2 Run `npm test`, `npm run typecheck`, the docs test and `openspec validate admit-beside-quarantine --strict`. Prepare concise evidence and checks once and forward the accepted verdict object verbatim.
