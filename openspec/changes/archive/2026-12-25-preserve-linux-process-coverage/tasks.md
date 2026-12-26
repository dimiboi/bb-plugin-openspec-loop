# Tasks

## 1. Linux detached-process inspection

- [x] 1.1 Reproduce the empty scan after an individual descriptor denial in `tests/host-detached.test.ts`. Fix the Linux scanner and verify that `EACCES`, `EPERM` and unexpected errors at the cwd, listing and descriptor read boundaries produce coverage blockers with bounded diagnostics. Assert that coverage diagnostics omit raw error text, commands and file targets.
- [x] 1.2 Implement bounded absence classification. Use a synchronized Linux child to verify that closing one listed descriptor can leave the table readable and another descriptor under a pinned root still finds the process. Exercise a confirmed exit, a zombie until reaped, table-read `ESRCH`, and a live or uncertain PID with missing cwd or table evidence. Include an empty list and a vanished link after a successful cwd read, and a two-value `NStgid` with a numeric collision. Run the existing matching-process and unrelated-process cases where the host permits `ps`. Reap every fixture child.

## 2. Clearance and release

- [x] 2.1 Verify through the existing coordinator and lifecycle fixtures that a host coverage error blocks a worker's clearance and an owner's close, reaches the settlement report where applicable, keeps the checkout held and allows a later explicit check when coverage is restored.
- [x] 2.2 Update the closeout guide to explain the PID, observation and errno diagnostic and the owner's explicit recheck after coverage is restored. Run the pinned documentation test.

## 3. Integration verification

- [x] 3.1 Run the hosted verification checklist on the final candidate, including `stock-archive-dispatch`, `stock-apply-drift` and `stock-close-archive`. Record whether each reached its intended result or reported a process coverage blocker and kept the checkout held. Run strict OpenSpec validation.

## Verification notes

The hosted Linux checklist passed, including the scanner tests that require process listing and strict OpenSpec validation. All 15 stock cases passed. The failed Archive dispatch left the checkout held with no Archive worker. Apply drift reached one confirmed archive and release after the owner answered and resumed. Explicit owner close released the checkout after Archive escalation. None of those runs encountered a process coverage blocker. The cause of the earlier permission denials remains unknown.
