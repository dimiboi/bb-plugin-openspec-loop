# Tasks

## 1. Archive formatting proof

- [x] 1.1 Add a regression to `tests/native-closeout.test.ts` for an otherwise valid archive whose newly generated canonical spec differs from the saved scratch result by the Whisparr Purpose blank line. Observe the current inspection first, then implement the narrow proof in host reconciliation. Test both gap forms, normal byte-exact confirmation, and that observation leaves the live bytes and modes intact.
- [x] 1.2 Bind the guarded candidate read to the raw observed entry and keep the final raw consistency and settlement checks. Test that changed content or literal-block spacing, an ineligible heading layout, a mode change, an existing spec, an unexpected or missing path, and a candidate that changes during observation still prevent confirmation.
- [x] 1.3 Reopen a saved pre-change intent with a recorded inspection in the existing closeout harness. Verify that owner status confirms it after full settlement and releases both holds with exactly one native invocation across archive and reinspection. Verify that incomplete evidence or a current settlement blocker retains the holds. Document the narrow exception in the closeout guide.

## 2. Current closeout reporting

- [x] 2.1 Update the installed parent skill and the closeout, progress, and status guides to distinguish the current disposition and settlement from historical stock results and recorded writer IDs. Verify with a fixture containing `inspection`, an absent current settlement blocker, and a stock `awaiting-writer-settlement` result. The report leads with the inspection reason and held resources and ends automatic settlement polling. Cover a genuine current settlement blocker and run `tests/docs.test.ts`.

## 3. Integrated verification

- [x] 3.1 With the repo-pinned Node and documented OpenSpec toolchain, run `npm test`, `npm run typecheck`, `bb plugin types --check`, and `bb plugin build`. Run the targeted packaged `fresh` case to verify normal native confirmation and checkout release. Validate this change with `openspec validate archive-formatting-closeout --strict`.
