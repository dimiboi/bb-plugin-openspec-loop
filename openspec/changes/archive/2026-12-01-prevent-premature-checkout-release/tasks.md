# Tasks

## 1. Close-time settlement

- [x] 1.1 Resolve the full stock resume chain by run ID using complete history. Require terminal runs and consistent handoff, attempt, owner, project, environment, change and workspace identity while allowing earlier source hashes to differ. Add workflow tests for multiple predecessors, a different earlier source hash, and refusal with claims intact on missing or incomplete history, conflicting identity or calls, a nonterminal predecessor, and a cycle.
- [x] 1.2 Extend the current close-time worker accounting and settlement checks to each run. Include hidden and archived Workflows threads and metadata-discovered replacements. Test a retry visible only in the detailed queue, a listed queued retry, active background work, missing or conflicting worker evidence, and the existing archived error standard. Use a handoff already resumed without new record fields and assert that the blocker identifies the earlier run, call and worker when known.
- [x] 1.3 Keep the existing current-attempt binding, verdict and cached-replay gates, pinned-process check, and transactional release. Test a conflicting start while an earlier worker is unsettled, then prove successful close and a different-change start in the same checkout after settlement. Exercise the existing archive-intent guard and inspection route and retain the close-versus-resume regression checks.

## 2. Verification

- [x] 2.1 Run the focused workflow regressions, `npm test`, `npm run typecheck`, `bb plugin types --check`, and `bb plugin build`. Use the disposable stock fixture to verify the earlier-worker close sequence if it can hold the state reliably. Record which sequence the fixture exercised and any limit on verifying the live race.

## Workflow follow-up

- Archive through OpenSpec Loop after independent verification clears the change.
