# Tasks

## 1. Compatible main-spec evidence

- [x] 1.1 Add a shared inventory digest that rebuilds entries from named path, mode and content fields in Verify's original order. Pin a populated historical Verify digest in a regression test and match it using both locally captured entries and persisted entries with reordered keys.
- [x] 1.2 Use that digest at snapshot, planning capture, intent preparation, baseline reconciliation and final consistency comparison. Exercise admission and confirmation with both empty and populated inventories and verify existing evidence and gate tests pass.
- [x] 1.3 Distinguish absent proof from a baseline mismatch in reconciliation. Test each missing proof category and an altered complete baseline, asserting that the mismatch identifies both the expected Verify digest and the observed recorded-baseline digest.
- [x] 1.4 Report expected and observed content or modes for the affected canonical file. Test changed bytes and a mode-only change and check that each inspection names the path and differing values.

## 2. Owner status and completion reporting

- [x] 2.1 Surface Loop disposition and inspection reason first in owner-visible status and resume responses. Exercise confirmed, unresolved and explicitly resolved handoffs, stock success with blocked closeout, and unavailable stock history after closure. Check that the stock execution status has its own field and that owner resolution has no confirmed outcome.
- [x] 2.2 Update the parent skill and README to lead completion reports with the disposition and inspection reason and to show the stock status separately. Check examples against the actual CLI fields, including archive path and checks on confirmation and the recorded discrepancies on inspection.

## 3. Real host RPC acceptance

- [x] 3.1 Seed the disposable BB integration project with multiple canonical inventory entries before Verify. Run a fresh closeout through the installed plugin, count exactly one live native invocation, verify the stored success, checks, archive and expected spec tree, and establish that the matching physical-root hold was released.
- [x] 3.2 In a separate populated run, lose the response after the native move, wait for settlement and recover the persisted intent through real host RPC. Assert the same confirmed disk result, one live native invocation total across recovery and repeated status, and release of the matching hold.
- [x] 3.3 Exercise separate content and mode-only disk differences before recovery. Verify each inspection reports the concrete file, its hold remains, repeated recovery leaves the files as observed, and the live invocation count stays at one.
- [x] 3.4 Run typecheck, the unit suite and the populated host RPC integration cases. Record check results for independent Verify, including the existing settlement, task completion, freshness, destination and archive gate regressions.

## Workflow follow-up

- After independent Verify accepts the completed implementation, run the assigned native Archive phase for this change and report the observed Loop disposition.
