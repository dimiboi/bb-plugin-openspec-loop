# Tasks

## 1. Reproduce the packaged failure

- [x] 1.1 Add a disposable stock CLI regression with an isolated home, allowlisted server PATH, and fixture setup tools invoked by absolute path or through a separate host environment. Assert that the effective server-side PATH cannot find Node, including after any launch preparation. Before the fix, run the real packaged raw CLI with stock validation and the full current inline source and record exit 127 and `env: node: No such file or directory`. Confirm that using the same raw entry via absolute Node reaches stock validation.

## 2. Implement and test stock CLI launch selection

- [x] 2.1 Update the shared invocation in `src/stock.ts` to resolve `BB_CLI` or bare `bb`, classify symlink and extensionless Node entries, preserve explicit native selection, and choose a managed launcher, standalone Node, or Electron in Node mode as appropriate. Verify matching managed launch with an inherited raw override, AppImage delegation, explicit native and independent selections, bare lookup, symlinks, and an actionable missing-runtime diagnostic using focused tests.
- [x] 2.2 Route Windows packaged validation through the actual JavaScript entry with argv-safe dispatch. When `BB_CLI` explicitly selects the managed `bb.cmd`, resolve the selected installation before removing the shim override from the outer JavaScript child's environment or running the corresponding inner stock entry directly. Test that explicit managed override with the full source and verify that the selected installation reaches stock validation without re-entering the shim. Retain tests for the packaged shim, explicit native executable selection and supported generic shim behavior. Exercise the exact packaged multiline source at its real escaped size and assert byte-for-byte argument delivery, with actual Windows execution where available and distinct evidence for simulated branches.
- [x] 2.3 Preserve the loopback server URL, project and owner on validation, listing, every history page and stop. Test with conflicting inherited values, multi-page JSONL and a failing stop that is dispatched exactly once. Preserve existing timeout, buffer limits, JSON behavior and stock error reporting.

## 3. Verify the integrated launch

- [x] 3.1 With the same minimal PATH constraints as the baseline, run the candidate against the real packaged stock server and full unmodified inline source. Exercise Loop start and its server-side stock validation where supported, or exercise the same production invocation boundary for a real stock validation and record the entry-point limitation. Verify the standalone and desktop-managed paths as appropriate and record the runtime, launcher, effective PATH proof, and outcome for each.
- [x] 3.2 Run the checkout typecheck, unit suite, BB plugin type/build checks and disposable stock workflow integration. Confirm the production diff is scoped to the launch boundary and preserves the pinned worker selection and workflow architecture. Capture any platform coverage limits and confirm fixture processes have exited.

## Workflow follow-up

- Keep the independent plan review and implementation verification in their assigned workflow calls.
- After verification, use the authorized native OpenSpec archive and confirm its recorded result.
