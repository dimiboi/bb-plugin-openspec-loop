# Design

## Context

Loop resolves the full phase selection before reserving Review. In the stock probe, Revise and Verify inherit Codex from the parent. Apply uses the saved Codex selection. The files under `fixture-skills/` contain scripted evidence instructions and only the deterministic provider registers that directory. Codex checks `.agents/skills/` in the checkout first, then user locations. A BB catalog listing alone cannot establish which source Loop will read.

## Goals / Non-Goals

Make the probe self-contained on a clean machine with the documented prerequisites. Keep the native Apply instructions intact. Leave production admission, shared scripted setup and mixed-provider assignments alone. Provisioning grants no authority to run Revise or Verify.

## Decisions

### Generate skills only for the stock live probe

Run provisioning in the `run_live` setup path after login and catalog qualification and before launching the parent. Other scenarios share the trial runner and preflight. Changing those common paths would also alter trials that intentionally use deterministic workers.

Use the standalone OpenSpec executable on the trial PATH. Run non-interactively with project scope, Codex tooling and a disposable custom profile selecting `update`, `apply` and `verify`. OpenSpec 2.3.0 omits Verify from the core profile. Reusing the contributor's profile would make results machine-dependent.

Generate in an empty directory under the trial root. Give that subprocess private home and configuration paths, including a private Codex home, so it cannot edit the login profile used by the live sessions. Copy only the three required skill directories, including any supporting files, to the checkout's `.agents/skills/`. Initializing directly over the greeting fixture could change its OpenSpec configuration or plan.

### Check the project sources before spending a model call

Check that each generated skill is readable at its expected project path. Keep the check local to the fixture. A user copy must never mask a missing project file. Exercise the real Codex resolver and phase mapping in an unpaid control to prove the source and content selected. Leave admission and digest checks to Loop.

Bound the generator by the time remaining in the probe. Record a safe operation label and, on a specific skill failure, its known phase and name. A generator failure can affect the whole set. Avoid inferring a particular skill from diagnostic text.

Preference saves and environment creation can consume the remaining observation time after skill generation succeeds. Immediately before `thread spawn`, compare the monotonic clock with the original probe deadline. If the clock has reached or passed it, skip the paid launch, report an inconclusive setup timeout and run ordinary teardown.

## Risks / Trade-offs

- **An OpenSpec version changes its profile or output layout.** Exercise generation with the supported standalone binary, including the pinned hosted version. Reject incomplete output before spawn.
- **Setup success could be mistaken for proof of continuation.** Keep the existing prompt, preference saves, model choices, barrier, limits and assessor. Review dispatch demonstrates that admission succeeded. Only the existing evidence chain can establish a positive wake-up verdict.
