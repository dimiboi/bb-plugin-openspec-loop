# Tasks

## 1. Replay and ownership

- [x] 1.1 Preserve exact replay and add narrow checkout alias replay to the existing start lookup and reservation transaction. Test a real Git worktree symlink through the production host resolver. Verify that pending and bound replays return the original handoff and attempt, preserve the original request, and create zero extra reservations or submissions.
- [x] 1.2 Verify that a different owner, host, canonical workspace, implicit checkout or changed request option retains existing ownership behavior. Exercise partial and failed identity, including failure that returns matching conflict keys, and concurrent equivalent starts. Run existing ownership, preflight-race and store-remapping regressions.

## 2. Version gate and diagnostics

- [x] 2.1 Share the exact stock inventory version qualification between new submission and the existing inventory proof points. Keep the manifest floors and independently qualify the moved-environment rejection when handling its acknowledgement. After verified admission, test an unverified dispatch-time version and an unavailable dispatch-time lookup separately. In both cases, assert that the resume remains pending and unbound, predecessor evidence and claims are retained, and the pending submission diagnostic includes the stock rejection text, the detected version or explicit unavailability, the verified version, the handoff, its held checkout path, and any archive hold with its planning root.
- [x] 2.2 Gate fresh starts after replay and submitting resumes before scope handling and attempt changes. Use disposable fixtures to exercise an unverified newer version and a failed or unusable version response. Assert the CLI error reports the detected or unavailable version, verified version and retained claims when applicable. Assert zero new reservations, submissions, scope check side effects or changes to stored handoffs. Cover resume with drift that would otherwise record a decision and a verified version that can submit normally.
- [x] 2.3 Exercise exact and alias replay, ordinary status and unbound, closed and archive-intent status-only resume under unverified and unavailable versions. Check saved receipts and outcomes and zero new submissions. Verify ordinary close, archive confirmation and release, and inspected resolution retain the checkout and any archive hold when inventory cannot qualify the version. Check the version and claims in the settlement diagnostic and retain the capped-page and membership-witness regressions.
- [x] 2.4 Update the README and installed parent skill guidance to explain the loading floor, exact submission requirement, and how to inspect a version-blocked handoff. Check the documented fields and commands against the supported CLI responses.

## 3. Integration checks

- [x] 3.1 With the repository-pinned Node 24.22.1, run the focused regressions, `npm test`, `npm run typecheck`, `bb plugin types --check` and `bb plugin build`. Strictly validate this named change and verify that the delta retains the canonical scenarios.
- [x] 3.2 Use the disposable packaged stock fixture to exercise a normal start and resume on BB 0.51.0, replay through a real checkout symlink and the existing moved-environment rejection path. Run `npm run test:stock` against the disposable instance and confirm its services are torn down. Use fixture-local version simulation for any packaged unsupported-version checks.
