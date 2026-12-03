# Tasks

## 1. Apply decision handling

- [x] 1.1 Guard Apply and Repair at `begin`, `opened` and `result` using the answer carried by the bound attempt and the existing revision gate. Reuse the original decision and record valid blocked results through the existing transaction. Run focused regressions for decisions first recorded at repeated `begin` and at `result`, exact restoration, persistent drift, a repeated decision request, and an `opened` request after a decision. Assert stable decision fields, accumulated process reports, and no new applied snapshot.
- [x] 1.2 Run focused recovery regressions for a clarification and a material answer recorded while Apply is live. Prove the old attempt remains blocked and a fresh attempt carrying the clarification can proceed, including a retained single-answer argument. Verify the existing material resume path requires accepted Revise and independent clean Review. Confirm that a transient block without a decision can retry to `done`.
- [x] 1.3 Exercise Verify clearance against a schema-valid stock-only `done` that disagrees with Loop's recorded Apply block. Assert that clearance is denied on the evidence conflict.

## 2. Stock Workflows integration

- [x] 2.1 Extend the packaged stock fixture to record Apply drift, restore the reviewed files exactly, retry completion, and forward the accepted blocked result. Assert from stock call history that the accepted result is saved as blocked and no subsequent Verify is dispatched. Check the initial Apply and Repair stop branches with the existing workflow harness where the packaged case covers only one branch.
- [x] 2.2 Select the pinned Node version from `.node-version` and run the focused regressions and packaged stock case, then run the repository's unit tests, typecheck, plugin type check, and plugin build.
