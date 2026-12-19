# Design

## Context

See proposal.md for the failure. The bundled workflow currently validates full stock results, passes them back as prior evidence and compares the first word of checker evidence plus findings. Loop already validates structured results, records workspace fingerprints and issues opaque acknowledgements for single-phase revision steps. A full workflow also needs enough information to choose the next call without access to Loop's database.

## Goals / Non-Goals

Keep one authoritative structured acceptance per call. Separate the stock workflow's choice of a candidate next call from Loop's authorization of that call. Preserve existing independent workers, plan and scope gates, retry budgets, settlement, admission, live failure classification and archive observation. No deployment, changes to other active plans, new provider, permission or operator override.

## Decisions

1. **Pin transport per stock submission.** Give new full executions (including ordinary resume and direct Verify) a distinct version in the persisted submission and stock arguments. Use a strict stock result schema for Review, Revise, Apply including Repair, and Verify. Keep the existing single-phase acknowledgement and Archive contracts separate. Route a successful acceptance on an opaque receipt plus verdict kind and only applicable typed decisions such as retry, revision or repeated findings. A clearance refusal can report a distinct unrecorded block with its diagnostic, never a successful receipt. A receipt alone cannot tell an isolated full workflow which branch to take. Accepting a second copy of the verdict recreates the failure.

2. **Commit before issuing.** Keep validated, normalized acceptance facts for each relevant call in the same durable transaction as its effects. Include transport version, handoff, attempt, run, phase, call, worker, full workspace fingerprint, verdict including scope and checks, and any issued routing decisions in the binding. Reuse the existing digest and exact comparison machinery. A mutable latest pointer alone loses earlier findings and retry evidence. A digest alone proves no acceptance. Look up the matching saved record and validate live stock identity, the whole returned object and the permitted next phase before trusting it. A forged flag might cause a stock dispatch, but can never authorize work. Fail closed on missing or conflicting evidence, even through a retry after refused clearance, a same-checker correction, an advance or direct Verify. Preserve the existing narrow lost-response proof for failed calls. A successful call with a missing or altered receipt is not a lost response.

3. **Deliver original context at clearance.** Let the workflow pass compact routing facts between calls. Give the worker its actual assignment through the prompt and authenticated begin response together. At begin deliver the immediate predecessor, accepted evidence with input matches, applicable owner answers, revision and outstanding checker findings with their repair history. Explicitly direct workers to use that context and forward only Loop's issued workflow result. Use the same durable source for retry identity and evidence, rechecks, continuation, direct Verify checkpoints and the original clean Verify checks used by Archive. Keep stock call results distinguishable from accepted phase evidence in status and trial reports. Rebuilding prior verdicts from stock text loses fields and fails after a process restart.

4. **Compare checked workspaces.** For each checker separately, retain its accepted findings fingerprint and round count across the repair path. Compare Loop's full checked workspace snapshots, independent of evidence, checks, finding text or order. On another findings verdict after repair at the same fingerprint, preserve the current findings and stop before another writer or Archive. A changed fingerprint allows the next repair within the existing limit. A clean verdict can end the cycle on unchanged inputs. Carry this rule through direct Verify, automatic revision and single-phase continuation of new work, including reload. Keep the existing eight-round bound and retry accounting. Use a typed stop decision from Loop for the inline workflow. Comparing prose or a digest of prose lets rewording buy another round.

5. **Compatibility is per run.** Interpret history by the submitted version and identity, including mixed predecessor chains. Preserve full-verdict equivalence and strict legacy checkpoint checks where they already apply. Do not select a legacy fallback from the shape of an untrusted reply. Preserve the single-phase receipt wire format, the existing owner decision path and authority for accepted results when a worker loses its return. Archive continues to use its existing next action, helper, observation and settlement proof. Avoid changing its wire format or treating a routing result as archive authorization.

## Risks / Trade-offs

- Earlier calls can disappear from a per-phase view. Retain the needed per-call data with the handoff under its existing retention policy and test reload after supersession.
- Stock fixtures and reporting tools read full call results today. Update the readers and scripted agent to check both compact replies and the saved evidence, preserving existing assertions about content, independence and safety.
- Large checks can exceed a single command window. Run focused regressions first and packaged cases individually in the foreground on isolated instances.

## Migration Plan

Read absent versions as the original protocol and keep already-submitted runs on their exact contract. Enable the new version only for new full submissions. Keep readers for prior formats. Before any future downgrade, drain or retain a compatible reader for active receipt runs. No rewrite of workflow history or existing handoff records is required.
