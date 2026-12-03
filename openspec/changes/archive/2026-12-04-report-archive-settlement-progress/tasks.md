# Tasks

## 1. Archive worker protocol

- [x] 1.1 Add the Archive-only stock schema, the opt-in `observe` response, and verbatim forwarding instructions in the inline assignment and the installed skill. Adapt the deterministic worker fixture to forward the returned `workflowResult`. Use focused workflow tests to exercise successful and observe-only reporting, early observation correction, and older assignments that omit the flag. Check that the ordinary phase schema excludes the new kind, and that observation issues no archive writes or durable outcome.
- [x] 1.2 Document and exercise exact helper error forwarding. In focused native and harness tests, trigger nonzero exit before intent and after authorization. Check the original diagnostic and exit status under the Archive call, the retained checkout in both cases, the absence of an archive hold before intent, and the retained archive hold and observe-only recovery after intent. Verify that a helper failure ends the call without relaunch or `awaiting-writer-settlement`. When a nonzero response follows a completed move, check that the execution error remains visible alongside any subsequent confirmation from fresh proof.

## 2. Owner status and reporting

- [x] 2.1 Return `checkoutReleased` from the exact record and update parent instructions, the parent fixture, and README to report it alongside the recorded disposition, exact helper or inspection evidence, any settlement blocker, and separate stock execution status. In the workflow harness, prove that a live writer blocks the first disk observation, then introduce renewed writer activity after proof commits and before release. Assert durable confirmation, `checkoutReleased: false`, the blocker and both held claims, followed by `checkoutReleased: true` and the same outcome after settlement. Check that inspection retains both claims and exposes exact differences while stock can report success.

## 3. Packaged acceptance

- [x] 3.1 With Node from `.node-version` and usable dependencies, run the focused workflow and native checks before the disposable stock cases. Exercise `fresh`, `recovery`, `content`, `mode`, and `close-archive` through the packaged fixture. Assert that the clean Archive result matches the Loop-issued payload with zero stock result corrections, recovery after response loss keeps the total live invocation count at one, and content and mode drift surface exact settled inspection with both claims held. Check that stock accepts `blocked` on the Archive schema. Use the fixture's isolated BB installation and storage.

## Independent Verify acceptance

Independently verify the final candidate using the pinned Node runtime. Run the focused workflow and native regressions, `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, and the disposable packaged cases in task 3.1. Strictly validate the named change and compare the two delta blocks with the canonical scenarios. Keep candidate package installation inside the disposable BB instances.
