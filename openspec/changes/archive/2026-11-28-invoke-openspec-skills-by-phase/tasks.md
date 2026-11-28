# Tasks

## 1. Dispatch phase skills

- [x] 1.1 Share the six phase-to-skill mappings between preflight and assignment construction. Add a seven-phase table test covering every skill and the independent read-only Review assignment.
- [x] 1.2 Send the resolved skill selection through both bb child creation and follow-up messages. Inspect the delivered input in tests for skill identity, exact change argument, provider, checkout and selected store. Cover a same-name command, a provider-native installation and an unavailable skill.
- [x] 1.3 Move standing Loop instructions into worker configuration and keep phase-specific clearance and result details with the assignment. Test Propose creation acknowledgement, narrowed Sync writes and the one-use Archive launch. Document the phase mapping in the usage guide and check it against the dispatch tests.
- [x] 1.4 Preserve dispatch identity across queued work, retries and reload. Test a pre-upgrade text assignment and a new skill-bearing assignment, including a stale retry and a changed catalog. Assert that recovery neither duplicates a writer nor grants stale clearance.

## 2. Recheck repairs against the reviewed plan

- [x] 2.1 Carry the verifier’s current findings into repair and the next Verify assignment on ordinary completion and recovery. Assert that each finding reaches the original implementer and verifier with its location, expected behavior and evidence.
- [x] 2.2 Direct Apply to repair in-scope defects when all task boxes are checked and return regression evidence in its result. Test that repair can proceed with the reviewed task text intact and that a changed acceptance criterion still triggers the owner decision and plan review. Document where workers record repairs.
- [x] 2.3 Exercise a SlackPeek-style run in a disposable fixture. Start with checked tasks and multiple findings, fix a subset, then fix the remainder. Verify worker reuse, the updated findings on each round, and zero Sync dispatches before a clean verdict. Exercise the no-progress and round-limit exits separately.

## 3. Integration checks

- [x] 3.1 Exercise initial and repeat turns in a disposable bb environment. Inspect accepted turn evidence for an actual skill invocation, confirm Review stays read-only, and check that the coordinator accepts only the cleared turn’s result.
- [x] 3.2 Run the full repository test suite and type check on the pinned Node version, build the plugin with `bb plugin build`, and validate this change with `openspec validate invoke-openspec-skills-by-phase --strict`.
