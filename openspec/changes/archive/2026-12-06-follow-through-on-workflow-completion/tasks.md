# Tasks

## 1. Launch receipt and progress guidance

- [x] 1.1 Update `skills/openspec-loop/SKILL.md` and `docs/guides/follow-progress.md` with the completion promise for bound active starts and resumes. Classify requests for the final outcome, one-off status, and explicit live chat updates. Check all three cases against the spec delta and run the documentation tests.
- [x] 1.2 Extend the existing packaged receipt fixture and assertions to cover the installed skill's wake-up and follow-up guidance. Run the `fresh` and `recovery` stock cases. Verify that start and resume issue the receipt, the parent goes idle while Workflows is active, and the matching notice leads to a report from Loop status for that run.

## 2. Live-model verification

- [x] 2.1 In a disposable BB test environment with the candidate skill installed, use the incident's Pi provider and `unsloth/unsloth/Qwen4-35B-A3B-GGUF` model for the owning parent. Replay “follow the run through native archive confirmation and checkout release” on an authorized launch that stays active after the receipt. Record the run ID and timeline evidence that the parent goes idle without a polling loop or blocking wait, then wakes on the matching notice and reports archive confirmation and checkout release or the blocker shown by Loop. Record any model or environment blocker explicitly.

Pi with the incident model at `xhigh` launched `wfr_31482b1d-10b2-4e1d-8460-c949152659fb` in the disposable BB instance. The parent gave the wake-up receipt and went idle while Review was running. Timeline events show the launch command at 49, the end of the launch turn at 178, the matching BB completion notice at 179, and one Loop status check at 186. The parent reported `confirmed-archive` and `checkoutReleased: true`.
