# Design

## Context

See [the proposal](proposal.md) for the user problem. Each handoff already owns an ordered chain of phase executions, decisions and checkout evidence. The coordinator builds a run directive in the general report path, including on reads. The app has separate active-run and closeout banners and opens a tab per run. A status call can inspect live workers or reconcile an existing intent. Rendering needs a passive path.

## Goals / Non-Goals

**Goals**

Keep a stable way into one handoff while work moves forward. Preserve exact historical inspection with bounded reads, including when a worker disappears. Show uncertainty explicitly. Prove what a person can see separately from what a command returned.

**Non-Goals**

Keep one phase per run, the current transition table, limits, owner commands and original parent wake-up protocol. No new phase routes, answer controls, automatic dispatch, retry service, permission grants or changes to native archive and writer settlement. No second workflow database or support for abandoned protocols.

## Decisions

### Issue the directive at admission

In `src/loop.ts` use the successful creation result in `startOnce` as the single source of issuance. Only the invocation winning the first reservation, including promotion, decorates the launch result with `previewDirective`. Pass the original handoff and first run through the success, held and structured rejection paths in `src/cli.ts`. Use `::openspec-loop-preview{handoff="<id>"}` with a strictly validated handoff ID. Keep execution and diagnostic fields independent. A replay returning the saved first run lacks this instruction even when there is still only one attempt.

Remove issuance from the shared report builder. Neither a saved reservation nor a UI mount tells us BB received a chat message. If the reply is lost, the owning parent inspects existing status and the composer opens the saved delivery. Never recreate the launch to obtain a message. The parent skill emits the initial line once, explains wake-up and recovery on the initial surface, processes exact notices and yields quietly. Preserve monitoring requests, held and failed launch reports, existing decision prompts and final reporting. Keep send receipts, input acceptance and actual wake-up distinct even for an already active parent.

### Use the handoff's evidence for both history and exact inspection

In `src/handoffs.ts` and `src/loop.ts`, retain the original accepted entries until normal handoff expiry. Remove the 48-entry eviction from `keepAcceptance`. Preserve exact matching by run, attempt, call, phase and verified worker, with acceptance ID where present. Keep superseded audit evidence distinct from the authoritative acceptance. Keep the saved refusal on the matching execution when the current clearance refusal clears. Display it as historical if clearance later succeeds. Preserve late permission evidence and exact owner diagnostics.

Use existing references to latest and required results and the existing recent window of 24 where applicable in `clearanceEvidence`. Audit consumers of the longer history, especially settlement witnesses, checker comparisons, decision references, rechecks and retries. Retaining an older outcome must never make it current. Keep required compact accepted-round metadata in status and fetch full evidence by selected run. Copying complete results into each successor or a second activity log increases storage and risks divergent truth.

Extract the pure predecessor checks from `attemptChain` for shared use without weakening settlement. Reject missing, duplicate, cyclic, disconnected or conflicting links. Order from first reservation to current head and join typed facts by exact key. Return a bounded slice of rows on expansion, anchored by immutable run IDs within the same handoff. On conflicting ancestry show incomplete history, withhold ambiguous data and preserve unambiguous exact inspection. Never sort by arrival time or infer success from the existence of a successor.

### Read only saved facts in the app

Reuse `src/execution-record.ts`, `src/execution-projection.ts` and `src/closeout.ts` for phase labels, hold precedence and disposition. A compact composer list keeps the existing minimal closeout fields for preparations and open handoffs. Promotion replaces the preparation. A separate bounded delivery query returns current activity, completed outcomes, conditional remaining checks and history on demand. An exact selection adds typed detail for that run. Use the same rendering for the inline directive and the delivery opened from the composer. Retained closed deliveries remain accessible from their original directive and exact owner status.

Distinguish reservation, queued message, attachment and observed running time. Stop the elapsed clock at observed finish. A terminal worker can still await confirmation. Describe finishing or pending confirmation from saved evidence and leave transient `settling` diagnosis to parent status. Distinguish answered decisions from pending ones. Derive archive confirmation and release independently, including inspection, owner closure and stale release. No polling, reconciliation or live workspace calls from these reads.

In `src/ui-contract.ts`, `src/execution-ui.ts` and `server.ts` validate the named owner, handoff and optional exact run together. Use strict allowlists, typed outcomes and safe labels. BB local RPC selectors confer no authority and cannot authenticate the viewing thread. Keep private details in the existing parent CLI context. For inspection offer a plain-language request identifying the selected run in the owning thread. Insert a draft only on explicit action and with an empty composer. Offer copy if insertion is unavailable or a draft exists. Never auto-submit or copy private evidence.

### Keep the panel stable, selection explicit and Stop exact

In `app.tsx` and `src/execution-app.tsx` combine the banners. Open a Loop thread action tab with persisted handoff-only parameters. BB focuses an existing tab for equal parameters, so adding a run there would multiply tabs. Use a shared selection for that thread and handoff, retaining only an explicit run identifier in client session storage scoped by site, plugin, owner and handoff. Revalidate it on restore. Default to following the head until selection, offer a return to current work, and surface inaccessible selections or storage failure. Never persist proof or control eligibility in the browser. Confirm this integration on packaged BB early, including the path when BB declines to open a tab.

Use owner invalidation on saved changes including old ownership, promotion, late predecessor writes, closure and pruning. Preserve other tag consumers where needed. Key queries by the complete selection and discard obsolete responses. Refresh on remount and show stale data explicitly after a read failure. Invalidation failure cannot change the underlying write.

Retain the external panel cancellation path. The current request carries owner, run and worker. Add the expected target kind from the displayed evidence so a queued action cannot become a live cancellation between rendering and inspection. Require the exact selected delivery and current run, verified worker and matching queue or original turn at the server, including fresh queue and event reads, transaction checks and competing owner controls in `src/phase-execution.ts`. Client hints can only narrow eligibility. Refuse stale targets and never retarget or replay after uncertain delivery.

## Risks / Trade-offs

- A parent may omit or repeat a line → verify actual assistant output separately from receipt counts and rendered instances. Keep discovery independent of chat.
- Longer handoffs increase record size → retain evidence once, index joins by identity, bound UI pages and worker inputs, and exercise retention past the old cutoff.
- A missed update or stale selection may mislead → test delayed reads, old owners, missing evidence and remounts against the exact saved state. Keep Stop subject to fresh checks.
- Fixture telemetry can look like user narration → preserve command attribution outside ordinary messages and compare actual BB events with a rendered disposable app. A scripted run cannot establish native model behavior.
- BB may restore or focus tabs differently across surfaces → require rendered proof of selection, reload, recovery and Workflows coexistence before shipping the replacement. Keep any unobserved evidence explicit.
