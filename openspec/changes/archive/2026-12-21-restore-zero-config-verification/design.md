# Design

## Context

See proposal.md for motivation. The original change, `openspec/changes/archive/2026-12-21-machine-observed-verify-checks`, is the map of what to remove: its design and tasks list every piece it added. Later work sits on the same files and stays:

- The per-handoff archive settlement lock in `src/loop.ts`, shared by advance, status, the background reconcile and resolve.
- The design principles page and its diagram.

The original change also dropped the nonblank free-text checks rule from `checkVerdict`, `prepareIntent` and reconcile. That part stays dropped: the brief forbids requiring a nonblank claim, and the "Results" section of `docs/design-principles.md` forbids code that interprets model-written text.

This change is delivered by the installed 0.4.0 Loop, which pins this repository's current declaration at start and runs its checks at Verify even after the candidate deletes `openspec-loop.json`. Those commands use `tests/pinned-node.sh`, `npm run test:docs:archived` and `npm run test:stock`, so the candidate must keep them working and must leave the checkout unchanged when they run.

## Goals / Non-Goals

**Goals:**

- No code path reads `openspec-loop.json` or runs a repository command on Loop's behalf.
- The handoff, archive intent, status and confirmed outcome carry no check-run data.
- Every safety property not added by the original change behaves as before: findings route to repair, freshness checks refuse changed inputs, missing verification evidence or inventories withhold archive, and release needs writer settlement.

**Non-Goals:**

- A `git revert` of the original commit. Later commits edit the same lines, so the removal is done by hand along the map.
- Restoring the nonblank-checks rule.
- Any replacement gate, setting or optional declaration.

## Decisions

**Remove, don't disable.** Delete `src/host-checks.ts`, its tests, the `runChecks` and `stopChecks` RPCs, the declaration schema and file name constant, `admitted.checks`, `checkRuns` on the handoff and on `verified`, and `declared` and `checkRuns` on `ArchiveIntent`. Leaving an unused reader or field would keep a path that a later edit could reconnect. Alternative considered: keep the file as an optional declaration. Rejected, because an optional gate still needs a default, and the default would be the behaviour restored here.

**Verify begin and result go back to their previous shape.** Verify begin grants clearance after the existing gates with no pending state for checks. The Verify result applies `checkVerdict`, the freshness check and the existing routes, with no added findings and no passing-run requirement. The Archive begin gate keeps its fresh clean Verify requirement and drops the passing-run lookup. Owner stop and checkout release no longer call the host to stop check jobs; writer settlement and the detached-process scan still gate release.

**Verify's assignment asks for the agreed checks again.** The Verify direction in `src/workflow.ts` returns to telling the verifier to run all agreed final checks on the final candidate, even if an earlier worker ran them, and to report them in its checks before returning clean. Loop does not read those notes. A clean verdict with zero findings and an empty checks list is accepted, as it is today.

**The archived-scratch-copy sentence leaves the worker assignments.** It describes one repository's docs test, so no general assignment carries it, for Apply, Repair or Verify. The contributor verification checklist in `CONTRIBUTING.md` keeps `npm run test:docs:archived` and explains why it runs on an archived copy, so contributors and verifiers of this repository still run it as an agreed check. `tests/pinned-node.sh` and `tests/docs-archived.mjs` stay unchanged.

**Proof of the outcomes comes from the files, not the verdict.** Tests assert what Loop and the disk show: the canonical specs and archived change after native archive, the confirmed outcome, the absence of check-run fields, the released checkout claim, and for the leftover file, that its command never ran. A scripted clean verdict is only the input that drives the run.

- `tests/preflight.test.ts`: the existing declaration refusal case becomes the admission case. Admission succeeds with no file and with a leftover file that is invalid JSON or a valid declaration, and the admitted handoff has no checks.
- Stock fixtures stop writing a declaration. The `fresh` case then proves that a clean checkout with no file reaches a confirmed native archive and a released checkout. One other lifecycle case writes a leftover declaration whose command would create a marker file outside the checkout, and asserts the marker never appears after the delivery archives.
- Coordinator tests keep the negative controls: a Verify finding is repaired and freshly verified before Archive, changed inputs refuse a result, and an intent missing verification evidence or an inventory withholds archive.

**Spec delta keeps scenario headings.** In "Independent implementation verification", every scenario heading stays. "The final candidate is ready for its agreed checks" again directs the verifier to run the checks, and "A check depends on the canonical specs that archive changes" now says no assignment carries a check-specific direction. The four declaration requirements are removed with a reason and migration. Nothing parses spec text to make this work.

## Risks / Trade-offs

- [A verifier skips or misreports an agreed check] → This was the risk the original change addressed, and no delivery has shown it. Independent Verify judges again, and the follow-up below watches ordinary deliveries for it.
- [Verify spends longer running the stock matrix itself] → Same cost as before the original change. Loop-run checks did not shorten it, they only moved it before clearance.
- [The installed 0.4.0 Loop runs the deleted declaration's checks on this candidate] → Expected. The candidate keeps the scripts those commands call, and its docs test passes on an archived copy where these requirements are removed.

## Migration Plan

None. Handoffs started by earlier versions are abandoned, not migrated. A leftover `openspec-loop.json` is ignored and can be deleted.

## Open Questions

- After a few ordinary deliveries, did any repository fail to start for lack of setup, or did a verifier miss an agreed check? Inspect the evidence before proposing a gate. If no delivery exercised the path, leave the question open.
