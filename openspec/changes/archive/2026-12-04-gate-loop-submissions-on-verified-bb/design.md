# Design

## Context

The manifest admits BB versions at or above 0.51.0. Worker discovery has an exact 0.51.0 check because that stock route honors the requested list limit. Its list response provides no effective limit or completeness marker. The fixed version also appears in the launch acknowledgement path, where it qualifies a different stock behavior.

Start currently uses raw request equality for same-parent replay and canonical workspace keys for conflicts. A disposable probe using the host resolver and a real Git checkout symlink reproduced an owning-parent conflict for the alias retry. Separate simulations reproduced a fresh launch and a scope decision on resume under unverified and unreadable server versions.

## Goals / Non-Goals

Qualify fresh submissions before they acquire write authority while retaining inspection and the existing settlement proof. The change is limited to checkout alias replay, version qualification, and owner diagnostics. Resume eligibility, inventory pagination and membership proof, and live worker and archive behavior stay governed by their existing rules.

## Decisions

### Share the inventory version qualification

Read the current server version from `bb.sdk.system.version().currentVersion`. Compare it exactly to the verified stock inventory version. A failed or unusable read yields an explicit unavailable version. Reuse this qualification at the existing short-list and membership-witness proof points and at submission admission. Continue checking the same inventory filters, pages, and witness. A newer version requires its own stock contract verification before it can qualify.

Keep the moved-environment acknowledgement check in the dispatch path, with its own exact version qualification at the point where Loop handles the rejection. Restoring the predecessor still requires the exact stock rejection and unchanged unbound reservation. If the dispatch-time version is unavailable or unverified for that acknowledgement, the existing pending outcome applies.

### Resolve replay before qualifying a new start

Keep the pre-resolution exact lookup. For an otherwise identical request from the same owner with a different explicit checkout path, defer its parent conflict long enough to attempt the existing identity-only host lookup. Use a successfully returned workspace and compare the pinned host, canonical checkout, planning root, active change directory and resolved store to the stored values. Preserve the request's other options, including the selected store, brief, change and existing-plan mode.

Carry the identity and conflict keys separately through the lookup. Failed host calls can supply partial keys for ownership diagnostics, including keys from the actual failing store resolution, with alias replay requiring successful complete workspace identity. Use the same classifier in the immediate reservation transaction so two equivalent starts can still produce only one submitter. Keep the existing reclassification on preflight failure, including when a peer wins while the version lookup is in flight.

After both replay paths, qualify the version before stock workflow validation, mutable plan admission and reservation. Return both replay forms through the existing status path.

### Qualify submitting resumes before scope handling

Keep the existing owner lookup and status-only branches for unbound, closed, and archive-intent handoffs. A bound open handoff without intent follows the existing read-only eligibility checks. Qualify the server version before reading the inputs for scope drift, which can record a decision, and before changing the attempt. The existing reservation and binding checks still govern a verified submission.

### Report version and claims in existing responses

Keep the nonzero CLI error response for a refused start or resume and the settlement blocker for inventory failures in status. If the dispatch-time version check cannot qualify a moved-environment rejection, preserve the stock rejection text in the pending submission diagnostic. In all three diagnostics, name the detected server version or its unavailability and the verified stock version. For a fresh refusal, say that the request acquired no reservation. For an affected open handoff, name the handoff, its held checkout path, and the archive hold and planning root when held. Status continues to surface durable receipts, outcomes, and stock execution status alongside any version blocker.

## Risks / Trade-offs

- An upgrade can strand older open claims until the running server has a verified inventory contract. Document the distinction between the package loading floor and the submission requirement, and explain how to inspect affected handoffs.
- A store can remap between identity and admission. Compare the full successful resolution for alias replay and continue to classify conflicts using only keys established by the failing check.
- Simulated versions can test refusal paths. The verified-version success and moved-environment acknowledgement use the packaged stock fixture to exercise the actual contract.

## Migration Plan

Use the existing handoff records, canonical workspace pins and response fields. The package keeps its existing manifest floors. Run stock fixture setup against its disposable server, host and storage.
