# Tasks

## 1. Validate and identify the existing plan

- [x] 1.1 Extend host preflight for active plans in the pinned checkout or registered store. Cover ready, missing, archived and incompatible plans. With only Propose missing, admit a handoff and diagnose the missing workflow on ordinary start. Retain ordinary start's existing-directory refusal.
- [x] 1.2 Check task totals, descriptions, unchecked state and source paths on the host. Test zero, partly checked and fully checked work, unavailable tracking, a wrong source and inconsistent totals. For a readable `tasks.md` containing one bare checkbox, alone or alongside a described unchecked task, assert the diagnostic names the file and reports 0 of 1 or 1 of 2 described, respectively, even when OpenSpec reports blocked.
- [x] 1.3 Run status, Apply instructions and strict validation on Sync's private copy of the change, config and main specs. Reject a MODIFIED delta that omits an existing scenario. Test temporary live edits and a remapped store with a valid same-named change during validation of an invalid capture. Reject a persistent plan or baseline-only edit, directory replacement or changed store mapping at the final comparison. Accept a valid skipped-spec plan and reject its variant with a symlinked note, naming that path. Check refusal preserves the workspace and its Git state.

## 2. Start and recover independent Review

- [x] 2.1 Include the mode in request equality and persist the initial Review phase, directory identity, plan digest and main-spec digest with the claims. Test identical concurrent starts and a repeated owner instruction after Revise edits the plan. Expect one run ID. Cover different modes, competing parents, preflight failure without residual claims and legacy requests with an absent mode.
- [x] 2.2 Require first Review clearance before reading the plan. Test plan drift and a baseline-only edit before dispatch (pause, no send) and after delivery (pause, denied `begin`). Cover reload with a saved intent or delivered attempt. Wait for an unsettled peer Sync, then check the admission digests again. Verify resume still blocks a changed baseline and a restored match clears one reviewer.
- [x] 2.3 Exercise clean Review and repeated findings. Check that only the first external Revise creates an author, later rounds reuse both children, and ordinary Revise returns to the Propose author. Check that eligible reviewed inputs reach Apply, checked tasks or stale inputs block first Apply, and interrupted `adopt-proposal` recovery still works.

## 3. Expose the parent handoff

- [x] 3.1 Add `--from-existing-plan` to start and its help text. Test flag parsing, default behavior, rejection on other subcommands, and forwarding of the brief and store or checkout options.
- [x] 3.2 Update the bundled skill and README with a handoff example and its CLI equivalent. Pass the owner's instruction verbatim as the brief on start and retry, read scope and acceptance criteria from the pinned plan, and return the run ID.

## 4. Exercise the complete path

- [x] 4.1 In a disposable BB project, prepare a valid plan using ordinary OpenSpec, hand it to Loop, and repeat the same handoff while the run is open. Confirm one run ID, independent Review on the original artifact contents, and normal progression through Apply, Verify and archive with the parent report.
- [x] 4.2 Run the repository test suite on the pinned Node version, TypeScript checking, BB plugin SDK compatibility and build checks, and strict validation of this change. Record the results.

## Verification evidence

- BB 0.50.1 ran the worktree build in an isolated server. Two identical starts returned `8d04bba3-0efb-4b0e-8d3d-c4ca79b09dba`. One reviewer cleared the original plan. Apply wrote the seven expected bytes, independent Verify cleared them, Sync updated the main spec, and Archive delivered the completion report to the parent. The run completed at generation 0 with one report.
- An earlier live run exposed a bundle-generated helper missing from the serialized worker command. After the archive-date fix, that run also completed through ordinary resume.
- The full repository suite passed all 339 tests on Node 24.22.1. Five focused Sync and Archive regression tests also passed against the archive-date fix. TypeScript checking, BB plugin SDK 0.6.157 compatibility, the server and host bundle build, and strict OpenSpec validation passed.
