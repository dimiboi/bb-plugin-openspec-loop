# Design

## Context

See proposal.md for motivation. The relevant current state:

- `checkVerdict` in `src/loop.ts` is a pure shape check. For a clean Verify it also requires a nonblank `checks` string. `outstandingRechecks` uses it to fold saved verdicts without the handoff, so it can't see recorded runs.
- Review already adds host-observed findings to a worker's verdict. At begin and again at result, Loop calls the host `review` RPC and appends its issues to the result, which then takes the normal findings route. Failed check runs can reuse that route.
- The workflow script reaches Loop only through the worker's `openspec_loop_phase` calls. Nothing runs between Apply's result and Verify's begin. Begin already has a non-granting `{ pending: true, reason }` response, used by the retry gate, and every assignment tells the worker to wait read-only when begin is pending.
- Start admits the plan on the host (`admitPlan` through the `intake` RPC) and stores the result as `r.admitted` on the handoff. That record is the natural place to pin the checks.
- The host `command` wrapper in `src/host-workspace.ts` only runs `git` and `openspec`, with a 25-second timeout and a buffered output limit. None of that fits a 25-minute matrix.
- `ArchiveIntent.checks` is the verdict's free-text list. `prepareIntent` and reconcile require it to be nonblank, and the confirmed outcome reports it.

## Goals / Non-Goals

**Goals:**

- Loop, not a worker, observes whether each declared final check passed on the exact candidate it archives.
- A process a check starts never outlives the check, the handoff or the checkout claim.
- A failed check takes the existing repair route, so routing gets no new branches.

**Non-Goals:**

- Running checks in parallel, or splitting the stock matrix across checks.
- Caching runs across attempts or handoffs.
- Changing the receipt format.

## Decisions

**Declaration file: `openspec-loop.json` at the checkout root, pinned at admission.** The shape is `{ "checks": [{ "id": "<kebab-case>", "command": "<shell command>", "timeoutMs": <positive integer> }] }`. One zod schema in `src/host-contract.ts` validates it on both sides of the RPC. `admitPlan` reads the file from the working tree and returns the parsed list in `handoff.checks`, so `r.admitted.checks` pins it for every attempt. A missing, invalid or empty file fails admission with a message that shows the expected shape. An object with a `checks` key leaves room for Loop to add settings later without a second file. Alternatives considered:

- A `checks:` key in `openspec/config.yaml`. Loop's config parser drops unknown keys, and OpenSpec's tolerance of them is unverified.
- Per-change checks in the plan. Every plan would repeat the stock matrix, and the plan is the artifact Apply works against.

**Run at Verify begin, poll through begin.** For Verify, after every existing begin gate passes and before the clearance grant is recorded, Loop looks for runs recorded for `(attempt, before.full)`. If they are missing, it calls the host `runChecks` RPC with a job key of handoff, attempt and fingerprint, the pinned list, and the workspace. The RPC is start-or-poll: the first call starts a background job, and later calls with the same key return its progress. While the job runs, begin returns `pending` with a reason naming the finished and current checks. When the RPC reports finished, Loop saves the runs on the handoff and grants clearance in the same begin call. One long blocking RPC was considered and rejected: host RPCs and worker tool calls aren't built to stay open for 25 minutes, and the pending shape already exists.

**Host runner: `spawn` in its own process group, not the `command` wrapper.** A new `src/host-checks.ts` runs the checks one at a time with `/bin/sh -c <command>` in the pinned checkout. Each check is `detached` so that it leads a process group. For each check, the runner:

1. Takes a workspace snapshot before.
2. Streams stdout and stderr into a bounded tail of the last 16 KiB.
3. Kills the group (SIGTERM, then SIGKILL after a short grace) when the timeout expires.
4. Kills the group again after any exit, so nothing the check left behind keeps running.
5. Takes a snapshot after.

The `catch` around group kills accepts only `ESRCH`. If the first snapshot differs from the requested fingerprint, the job ends with a mismatch, and Loop refuses begin with the existing "inputs changed" error. Jobs live in a host-process map keyed by the job key. A restarted host has no job and no recorded runs, so the next poll starts again. That restarts a missing run. It doesn't retry a failed one. The ticket suggested reusing the `execFile` wrapper. Its file allowlist, fixed timeout and buffered output are wrong for this, so the runner uses `spawn` directly.

**Stopping jobs with the handoff.** A check job's processes are children of the host daemon, not orphans, so the detached-process scan in settlement can't see them. Loop calls a host `stopChecks(handoff)` RPC on an owner stop and before it releases the checkout claim. The RPC kills every group for that handoff and waits for them to exit. Release treats a failed `stopChecks` like any other unproven settlement.

**Record shape.** The handoff gains `checkRuns: { attempt, fingerprint, runs: CheckRun[] }[]`, trimmed like `acceptances`. Each `CheckRun` holds:

- `id` and `command`
- `exitCode` (a number, or null when there is none)
- `signal`, when there is one
- `timedOut`
- `durationMs`
- `outputTail`
- `before` and `after` fingerprints

A run passes when `exitCode === 0 && !timedOut && before === after`. Clearance returns the runs for the current fingerprint as `checkRuns`, next to `accepted` and `rechecks`.

**Drop the nonblank-checks rule.** Once recorded runs gate a clean result, requiring a nonblank `checks` string only makes the worker write prose, and acceptance would depend on whether it did. `checkVerdict` keeps only the shape rules: a clean Review or Verify has zero findings, and a findings verdict has at least one. That keeps it pure, so `outstandingRechecks` still folds saved verdicts with it. `prepareIntent` and reconcile drop their nonblank-checks requirement and the matching `differences` entry. `checks` stays in the verdict and the intent as optional notes. An empty list is valid.

**Gate at the Verify result, not in `checkVerdict`.** After `checkVerdict` and the existing freshness check, a non-blocked Verify result reads the runs for `(attempt, after.full)`:

- Each failed run becomes a finding. `location` is `check <id>: <command>`, `evidence` holds the exit code or timeout, the duration, any fingerprint change and the output tail, and `expected` says the check exits zero without changing the checkout. The verdict becomes `findings`, the same way Review appends native issues.
- With no failed runs, a clean verdict needs a passing run for every pinned ID. Otherwise Loop throws and records nothing. This is the negative control against a verifier that claims checks passed. When Loop accepts the clean Verify, it saves those passing runs with `r.verified` as `r.verified.checkRuns`, so they belong to the accepted Verify and not to an attempt.

**Archive gate.** Archive can run in a different attempt than the Verify that recorded the runs: the completion-driven continuation maps an accepted Verify to Archive and opens a new attempt. So the gate never looks runs up by attempt. The Archive begin gate in `src/loop.ts` repeats the passing-runs check against `r.verified.checkRuns` on `r.verified.full`. `ArchiveIntent` gains `declared` (the pinned IDs) and `checkRuns` (copied from `r.verified.checkRuns`). `prepareIntent` and reconcile on the host require a passing run with `after === verified.full` for every declared ID, and report a missing one in `differences`. The confirmed outcome carries the runs without output tails. The free-text `checks` stay in the intent as optional notes and are never required.

**No rerun within an attempt.** The attempt key only decides reruns at Verify clearance. Runs are keyed by attempt and fingerprint. A Verify retry, replacement or re-verification on the same fingerprint reuses them, and a failed run there can only lead to repair. A new attempt is an owner action: resume or direct Verify. It gets fresh runs, which lets the owner rerun checks after fixing the environment without Loop retrying anything on its own.

**Verify assignment.** The Verify direction in `src/workflow.ts` drops "run all agreed final checks". The archived-scratch-copy sentence in the shared `testPreparation` applies only to Apply and Repair: in this repository that check is the declared `docs-archived` final check, which Loop already runs and records, so Verify is not told to run it again. It says that begin may stay pending while Loop runs the declared checks, and that the verifier receives the recorded runs and judges intent and quality with them. The verifier may run focused checks of its own, but those are notes.

**This repository's declaration.** `openspec-loop.json` declares:

- `unit` (`npm test`)
- `typecheck` (`npm run typecheck`)
- `plugin-types` (`bb plugin types --check`)
- `docs-archived` (a new `npm run test:docs:archived`)
- `stock` (`npm run test:stock`)

Each gets a timeout at least twice its observed duration. The `docs-archived` script copies the tracked and non-ignored untracked files to a temporary folder, archives every active change there with the host's `openspec`, runs `tests/docs.test.ts` in the copy, and removes the folder on every exit path. It never writes to the checkout.

## Risks / Trade-offs

- [The declared command runs with the host's environment, which may resolve a different Node than `.node-version`] → A task checks the runner environment on the real host. If it differs, this repository's commands select the pinned Node explicitly. Loop stays runtime-agnostic.
- [Verify waits about 25 minutes before the verifier can start] → The verifier no longer reruns the matrix itself, so the total time is about the same. Starting checks when Apply is accepted is the follow-up if the wait matters.
- [A check passes only because it was flaky] → Same exposure as before, but now recorded with its output. A flaky failure goes to repair, and the fix is in the test.
- [A check's leftovers escape its process group, for example a daemon that calls `setsid`] → The existing detached-process settlement still finds orphans in the checkout before release.
- [A test writes ignored files, such as caches] → Ignored files don't affect the fingerprint, so that isn't a change. A write that does change the fingerprint is a finding, by decision.
- [The stock fixture checkout lacks a declaration] → Fixtures declare a trivial passing check. Coordinator tests stub `runChecks` and `stopChecks` in the shared harness.

## Migration Plan

None. Handoffs started by earlier versions are abandoned, not migrated. Checkouts without `openspec-loop.json` are refused at start with guidance.
