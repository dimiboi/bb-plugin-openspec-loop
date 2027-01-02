# Design

## Context

The coordinator already records one execution per phase and one acceptance per exact call. Today the decision schema requires scope authority for any revision, `pendingRevision` follows the request flag and ordinary resume copies every answer and clears checker progress. Those rules conflate a proposed correction, a grant to make it and a decision to restart stopped work. The accepted Apply reply can be lost even when the evidence is intact.

## Goals / Non-Goals

Keep one handoff, predecessor chain and owner. Preserve the patch and failed attempts while invalidating only affected proof. Retain the fixed phase table, one worker per run and explicit parent advance. No free phase selector, prose classification, automated retry, new UI control, scheduler or separate workflow store.

## Decisions

### Separate the request, answer and chosen action

Reuse the strict phase tool's `decision` on `result` with `escalate` only. Require kind, question, evidence, consequence and boolean `planRevision`. Both routine and scope can propose either operation. Permission requires false and stays with BB. Keep validation errors in the same live call. Keep escalation without a question as inspectable evidence. Preserve the exact acceptance independently of worker exit, late blockers and duplicate submissions.

Extend the owning parent's CLI as follows. Reject incomplete, conflicting or foreign forms before mutation.

- `question <run> <attempt> --kind routine|scope --question <text> --evidence <text> --consequence <text> [--plan-revision]` opens one decision against the exact current completed escalation without a question or a saved pre-intent blocker such as a blocked native assessment. Resolve the source from the current call. Reject ambiguity, an existing question on that source or an attempt to convert native permissions, settlement, dispatch, interruption, Stop or missing evidence into a decision.
- `question <run> <attempt> --elevate <decision>` raises an unanswered routine request to require human direction. Preserve its ID, original request, link and elevation time. Never lower authority.
- `answer <handoff> <attempt> <decision> --source parent|human --answer <text>` records one immutable nonblank answer verbatim. Scope, elevation and observed drift require human direction. Preserve the existing separate `--adopt <fingerprint>` form with optional explanation. Neither form starts work.
- `resume <run> --attempt <attempt> --decision <id> [--decision <id> ...] --operation continue|revise` consumes all governing answers together. Repeat the flag once per decision. Each ID identifies the immutable answer on that source. Require the exact completed current run and attempt. Never combine with Verify-only. Exact owner status lists every governing decision with its individual state of unanswered, answered awaiting resume, reserved awaiting clearance or delivered. Recover lost replies by inspecting the exact source and successor.

Keep decision records and links in the handoff alongside the existing ordered answers and source references. Save source type and exact handoff, run, attempt and call, original request or observed evidence, required authority, timestamps, answering source, chosen operation, consuming successor and first clearance. Reference accepted payloads by key. Avoid deriving delivery from string equality or overwriting an earlier decision as a new one opens. Keep historical links through retention.

The parent compares alternatives against the applicable brief, admitted artifacts, latest authorized answers and evidence. It handles a missing case within agreed behavior and elevates a new behavior, uncertain intent, consequential tradeoff, new authority or irreversible action. Ask once with options, consequences, recommendation and room for a custom answer. Never infer consent. The parent interprets the response. `continue` means the agreed terms and existing prerequisites still apply, including when a suggestion was declined. Changed criteria require `revise`. Code enforces mandatory revisions for observed drift and existing unresolved revisions regardless of a proposed clarification. BB's cooperating parent reports the source of human direction. This record cannot authenticate a person.

### Derive the earliest eligible phase

Extend the shared coordinator transition checks. Keep ordinary advance on the existing typed edges. No advance, generic resume or stale completion can consume an answer or skip an unresolved escalation. A structured decision can be answered before worker settlement but cannot authorize further work on that call.

| Current evidence | Eligible action after qualification |
| --- | --- |
| Authorized revision from any phase before intent | Revise, fresh independent Review and native reassessment, Apply checking the existing diff and affected completed tasks, then fresh independent Verify. |
| Review clarification | Fresh read-only Review on current eligible inputs. |
| Revise clarification | Fresh Revise for the pending correction, retaining its original findings or revision authority. |
| Apply or Repair clarification | Fresh Apply under matching reviewed meaning and canonical specs with exact accounted partial work. Keep outstanding repairs. Require full Review input match before first implementation edits. |
| Verify clarification | Fresh Verify on the exact accepted Apply snapshot with unchanged reviewed meaning, canonical specs and applicable prior answers. This uses the resolved escalation and cannot satisfy failed-Verify recovery. |
| Pre-intent Archive clarification | Recheck the exact clean Verify and repeat native assessment before fresh Archive. If Verify had a native assessment blocker, re-enter independent Verify from eligible Apply and repeat assessment. |
| Recorded archive intent | Only owner-side settled disk reconciliation or explicit inspected resolution. No new question, answer, phase, helper or invocation. |

Use the chosen operation for revision tracking, preserving an earlier pending correction through a later clarification. Invalidate affected Review authority on revision and all dependent Apply, Verify, direct entry and archive authority. Preserve the reviewed baseline for drift detection. Only authorized Revise may change planning meaning, with unchanged implementation and canonical specs at result. Reassess the full plan with native Review using the actual implementation-start state. Match accepted revised inputs through Review and require a clean Review for that revision. Superseded proof stays historical.

For a changed implementation under the same reviewed meaning and canonical specs, keep valid plan clearance, supersede the affected Apply and Verify checkpoints and discard derived closeout authority. Re-enter Apply for authorized, accounted work before fresh Verify. Keep the existing stricter pre-implementation, interrupted writer and first-clearance gates. A checkbox never establishes completion. Missing or conflicting attribution holds the claim. An untrusted interruption still requires independent Review or required Revise and Review, carrying original grants and trusted inputs. Keep exact adoption or restoration, including the first resumed fingerprint check. A generic answer cannot satisfy that gate.

Compare observed drift with the last trusted inputs even when a revision is proposed. Save drift as a separate human decision pinned to the observed full fingerprint. Preserve the routine request whether answered or pending. If drift first appears during resume, save the new obligation and refuse that resume without consuming anything. The owning parent inspects all decisions and obtains the missing direction. A change to the pinned inputs leaves the hold and original evidence intact.

At reservation compare the supplied IDs as a set with every outstanding decision governing this attempt. Exclude historical delivered answers and the separate interrupted-baseline action. Reject omissions, duplicates, extras, stale IDs, unanswered entries and any operation other than `revise` when drift governs. Bind every answer in durable answer order to one revision and consume them atomically with the reservation. Revalidate the exact set, source links, answers, operation and drift fingerprint at recovery and first clearance. On mismatch retain the hold and grant no further authority. Do not treat subsequent authorized revision edits as unexplained drift or let them mask an unrelated change.

### Reserve once and clear against the same proof

Use the existing SQLite reservation transaction and launch journal. Extend resume qualification with the exact sources, immutable resolutions, operation, current full fingerprint and affected prerequisites. Check BB and OpenSpec versions, parent and pinned environment, physical identities and claims, frozen selections and skills, complete predecessor and process settlement, quarantine, permission evidence and live inputs. Repeat relevant checks at dispatch recovery and first clearance. Keep the existing strict failed-live-Verify route and its matching answer requirement separate.

Commit against current durable evidence. Preserve compatible notices, cleanup and observations. Refuse changed authority, cancellation, competing activity or a stale binding. Link consumption and reserve the successor atomically. The dispatch claim still admits one send. A fresh scoped restart after an owner Stop additionally requires `--after-stop` on that exact stopped run under explicit owner direction. Reject the flag on an unstopped run. A stop is durable for that run until a new reservation wins. Panel cancellation remains execution-specific. A pending or denied native interaction, including a late denial, cannot be cleared with a decision. Retain it on its call and require native handling and the existing explicit owner recovery rules.

If the reservation lease expires with positive proof dispatch never began, require the same scoped form naming the reserved run and attempt with its recorded decision set and operation. Recheck all sources and the reservation without consuming again. If a terminal rejection proves no worker was created or Stop cancelled before dispatch, explicit recovery names that current attempt, carries the same binding into a fresh reservation and retains the rejection or stop. After a later interruption before clearance retain undelivered context and apply the existing interruption gates. Uncertain dispatch permits inspection only until restored proof. Never use a predecessor acceptance as a verdict for its successor.

At first eligible begin revalidate the reserved fingerprint, source and dependencies, exact original live turn and independent settlement. Refuse changed inputs without granting access. Deliver ordered answers and exact references once in clearance, including the applicable answer on a pre-intent Archive revisit. Preserve the helper-only Archive protocol. Keep the original brief restricted to successful prepared Review and Revise clearance. Keep worker launch arguments small, with recent context plus required links in clearance. Show only safe typed history labels in local views.

### Preserve bounds and open findings

Direct Verify to use `iterate` for defects repairable under the reviewed plan and current authority. When a plan correction or more authority is also needed, `escalate` takes precedence even for a reproduced defect or an unmet requirement despite green tests. In either case report every established finding together with its location, evidence and expected correction promptly after commands settle. Skip the remaining expensive checks on that candidate. Carry unresolved checker findings and linked repair calls across all detours, including findings attached to escalations. Do not count an escalation as an iterate. Only a clean eligible independent result clears that checker's outstanding work. Preserve each checker's count, last checked fingerprint and subsequent repair evidence through routine resume, Verify-only, reload and intervening revisions. Stop another iterate on unchanged repaired inputs or the eighth finding round. A valid clean result remains eligible. Only explicit owner-directed ordinary resume by the exact run stopped for checker progress starts a new budget for that checker. Preserve the findings and other checker's count.

Demonstrate repeated escalation with different wording first. Compare unresolved source phase and outstanding work, checked full fingerprint and chosen operation across the unresolved chain. Ignore new call or decision IDs, wording and answer text as signs of progress. Refuse a repeated combination and show the earlier call. A changed operation still requires its own prerequisites. Keep the obligation open until the affected work succeeds, even across a successful intervening phase. Exercise a cycle with changed inputs too. If repeated revisions evade both checks, use the existing eight-round ceiling for returns to that unresolved source after reproducing the cycle. No independent retry service or automatic reset. The parent changes approach or stops and limits identical retries after an uninformative failure to one.

## Risks / Trade-offs

- Misjudged scope → Keep worker requests, observed blockers and human direction distinct. Agent judgment is tested in ordinary use. An unnecessary approval for an agreed case or a missed escalation for changed behavior would disprove the expected improvement. Scripted success only proves the protocol.
- Concurrent or delayed evidence → Run ordered conflict and compatible controls through competing coordinators and disposable BB. Check grants, actual calls, saved records, disk and release separately.
- Lost context on a long detour → Keep required references beyond the recent window and fail closed on missing source links. Exercise more than 48 calls with genuinely eligible inputs.
- Breaking parent command forms → Update the parent skill, guides, fixtures and registered usage together. Finish or close active deliveries before upgrade. No migrations or compatibility layer for abandoned protocols.
