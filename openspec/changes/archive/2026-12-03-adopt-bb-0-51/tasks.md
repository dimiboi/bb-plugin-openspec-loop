# Tasks

## 1. Adopt the BB 0.51 baseline

- [x] 1.1 Raise the BB and SDK engine minimums, update the exact development SDK pin and lockfile, and document the new minimum in the README and plugin overview. Verify the manifest ranges against BB 0.50.x and 0.51.0 and run `bb plugin types --check` on 0.51.0.
- [x] 1.2 Update the version-sensitive resume guard and its fixture for the stock 0.51.0 pre-creation environment rejection. Exercise the ownership case in the disposable stock fixture and verify exact rejection restores the predecessor while a lost or ambiguous response leaves the attempt pending.
- [x] 1.3 Refresh current-version guidance in the parent skill and archive prompt. Exercise a handoff with an earlier source digest through status and authorized resume or reconciliation, checking its binding and existing intent protection.

## 2. Attribute failures in the open handoff

- [x] 2.1 Return run-level and last-call evidence separately in ordinary status. Extend the existing status tests for a failed worker, a dispatch failure with zero calls and a failed Archive dispatch after a clean Verify. Assert exact error text and ownership of the worker and verdict.
- [x] 2.2 Update the parent skill and README with the Verify-to-Archive example. Verify the parent report from a bound failed run and cover a stock success with a blocked verdict and a closed handoff inspected after history expiry.

## 3. Account for workers during release

- [x] 3.1 Implement explicit thread pages and bounded metadata batches in the shared release check. Make the workflow harness honor limits and offsets. Test an empty inventory, exactly one full page and multiple pages containing a hidden archived predecessor replacement.
- [x] 3.2 Establish the effective limit or independent completeness evidence before accepting either a short first page or the multi-page membership witness. Exercise reordered pages with a skipped worker and distinct returned IDs, duplicate IDs, changed membership, and failed reads. Add regressions for a first page silently capped below 200 and a witness requested at 201 silently capped at 200 whose IDs match an incomplete scan. Assert the coverage blocker retains the checkout claim and any archive hold in close, archive release and inspected resolution.
- [x] 3.3 Verify a fresh complete inventory permits normal release once the worker and its commands settle. Retain tests for missing historical writer evidence, pending interactions, queues and native processes. Explain inventory blockers and repeat inspection in the README.

## 4. Identify blocking tasks

- [x] 4.1 Enrich settlement diagnostics for every BB background-task count that blocks release, including `activeWorkflowCount`. Read fresh background-task evidence covering commands, agents and local workflow tasks during the release recheck for each worker, even after a quiet inventory. Cover terminal open-handoff status before close. Test active and idle workers, multiple tasks, a failed lookup and a task disappearing between reads. Include a local workflow task found in inventory and a regression where a local workflow task starts after a quiet inventory and the worker remains idle with zero active background agents. Assert run, call, worker, task item ID and description. Test an unavailable fresh observation after a quiet inventory. For activity or uncertain coverage, assert the operation retains the checkout claim and any archive hold and sends zero task-stop requests.
- [x] 4.2 Teach the owning parent to report the run, call, worker, task ID and description when available. Verify the documented `bb thread background-tasks list <worker-id> --json` inspection command against BB 0.51.0 and check parent reporting when details are unavailable.

## 5. Verify the packaged plugin

- [x] 5.1 Run `npm test`, `npm run typecheck`, `bb plugin types --check` and `bb plugin build` on the minimum supported host. Check the installed candidate in the disposable stock BB 0.51.0 harness with `npm run test:stock`, including a normal archive and recovery. Exercise a multi-page inventory with a hidden, archived superseded worker from a predecessor attempt beyond the first page and prove a positive stock task-detail lookup on that worker. Assert the owner report includes the run, call, worker, task item ID and description. Verify against the stock route that the fresh recheck sees a local workflow task that becomes active after a quiet inventory while its worker stays idle, reports its attribution, retains the checkout claim and any archive hold, and sends zero task-stop requests. Exercise uncertain inventory coverage and verify the checkout claim and archive hold survive, then verify release on fresh, complete, settled evidence. Exercise a Loop-bound run whose Archive dispatch fails after clean Verify, and assert ordinary status and the originating parent’s completion report show the actual Archive dispatch error and absence of an Archive worker, while the prior worker and verdict are attributed to Verify.
