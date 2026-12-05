# Design

## Context

The shared call in `src/workflow.ts` currently embeds one literal selection. Start validates that source and resolves skills for one provider. The handoff stores a workflow source hash, stock arguments, selected skill identities and a single skill-provider marker. Stock captures the origin thread’s execution options afresh for each submitted run, including resume. Omitting worker options alone would therefore allow model drift across attempts.

## Goals / Non-Goals

Keep editable preferences separate from the durable record of what a handoff will run. The settings scope is one BB server across its projects. Project configuration, account synchronization across servers, per-run override controls, service-tier selection and permission overrides are outside this change.

## Decisions

### Store only explicit preferences

Register a plugin app through the manifest and add a `settingsSection` for the six workflow phases. Each row displays “Use starting thread” or its saved selection. An explicit edit opens BB’s `experimental_ProviderModelPicker`; save commits a complete selection, cancel discards the draft, and clear removes the override. Seed new drafts from the available BB catalog. Keep a saved unavailable choice visible until the owner replaces or clears it. BB can offer service tiers in the picker; identify that Loop uses only provider, model and reasoning, and omit tier from storage and dispatch.

Use the server plugin’s existing SDK context for a read RPC and a per-phase save/clear RPC backed by `bb.storage.kv`. Store a separate namespaced key per overridden phase so a write from another settings window to a different phase cannot overwrite it. Read the keys as one list at admission. Validate the phase, exact selection shape and values on the server when saving and reading. A missing key means inherit. A malformed stored entry produces an actionable error. Declarative settings support primitive values and static lists; storing JSON in a text box would make users enter model IDs and reasoning levels manually.

### Freeze the six effective choices at admission

After duplicate and conflict checks, resolve inherited phases as stock would for a call with selection omitted. Read the starting thread’s provider and BB default execution options in the pinned environment. Find the available provider and model using stock’s catalog lookup, including selected-only models. Keep the requested reasoning level if the model advertises it. Otherwise use the model’s catalog default, matching BB 0.51.0 inheritance. A stored thread reasoning level may therefore differ from the resolved level. Resolve overridden phases from their saved tuples. Freeze a selection only after stock accepts its full explicit provider, resolved model and reasoning level in the pinned environment after selected-model lookup. Carry the six accepted selections in the durable stock arguments when reserving the handoff, alongside the skill identities. Reuse the winning reservation for concurrent or duplicate starts. The map records BB worker preferences and can be excluded from assignment prompt text. A resolved BB call in stock history establishes the BB preference used for the call. History alone cannot establish provider-side reasoning effort.

The packaged workflow stays static. Construct the complete options object in a local variable, including the tuple keyed by canonical phase, then pass that variable to the common `agent(prompt, options)` call. BB 0.51.0 rejects dynamic selection fields and spread properties inside an inline options object at the call site. Repair and Inspect still use the tuple of their canonical phase. Stock supplies the effective permission policy. The existing source hash and exact argument comparison bind each run to the selected map. On resume, carry that map from the predecessor. Calling stock with implicit inheritance would allow a later parent edit to change the worker.

### Validate the selections the attempt can dispatch

Validate the unmodified packaged workflow source with stock. Because the script reads tuples from arguments, stock’s static validator cannot see their values. Before a reservation, also use stock’s literal-selection validation with a small validation-only workflow containing the distinct applicable tuples, serialized as literal `agent()` options. This checks that normalized inherited tuples can be sent explicitly as well as validating overrides. Map a rejected tuple or source line back to its phases and confirm both validations use the pinned execution environment. A focused stock regression validates and dispatches the same unmodified packaged source to exercise the runtime options.

Stock BB 0.51.0 accepts the exact catalog default explicitly when reasoning discovery is known and the advertised effort list is empty. Preserve that exception. For an ACP model with unknown reasoning discovery and no advertised efforts, stock can resolve implicit inheritance to the catalog default while rejecting the same level explicitly. If the inherited reasoning level cannot be verified for explicit dispatch, collect every affected phase and report that BB could not verify its reasoning level. Guide the owner to retry when BB can verify the selection or choose a supported override for each affected phase. Stop before reservation or submission.

On every start or resume that can dispatch workers, resolve the current parent permission mode using the same execution defaults as stock for a new run. Check it against the capabilities of every provider the attempt can dispatch, including overridden, frozen inherited and recovered legacy providers. An incompatibility reports the affected phase, selection and mode before reservation or submission and leaves any predecessor bound. Stock still rechecks the actual mode and selection at dispatch. An unavailable tuple or stale skill must never trigger automatic model substitution.

Resolve each required OpenSpec skill using its phase’s effective provider through the existing native lookup and provider-filtered BB skill catalog. Preserve the selected source identity, digest and worker open check. Keep existing-plan admission’s Propose exemption and the skill-free nature of Review and Archive. Archive-intent reconciliation through owner status bypasses selection validation and worker dispatch entirely.

### Keep recovery compatible with older records

Treat a missing selection map as a legacy record. Preserve running and pending submissions, including their original source hash and arguments for binding. At the first authorized resume that needs workers, use matched predecessor evidence to identify the historical worker policy. For a known pinned submission use its historical Codex tuple even when the stock origin was a different provider. Verify the policy from known historical source identity or equivalent authoritative evidence. Skill-provider provenance alone cannot identify a model.

For a known inherited submission, use authoritative resolved execution tuples from stock call history associated with the bound predecessor, tracing cached calls to their live source when needed to establish provenance. Read the history fields and pages needed to verify the effective tuple for the shared inherited policy. Prefer the resolved tuple when stock normalized the origin setting. Use stored origin options alone only when authoritative historical evidence establishes that stock inherited them without normalization. The current catalog cannot establish what stock resolved at that time. If the required historical tuple is missing, conflicting or otherwise unprovable, report the reason before reserving or submitting and retain the predecessor binding.

Before reserving or submitting a legacy resume that needs workers, require stock to accept the same verified historical provider, model and reasoning level explicitly in the pinned environment after selected-model lookup. If stock only accepts it through implicit inheritance, identify the affected phases and selection, explain the stock restriction and retain the predecessor binding. Current defaults and saved overrides may differ from that historical preference and cannot replace it.

Reuse skills when their provider provenance matches the recovered selection, otherwise resolve the required identities before reservation. Persist the recovered map and skill identities together in the new attempt. Subsequent resumes use the ordinary path. Existing archive intents stay on their status-only reconciliation path.

## Risks / Trade-offs

- **A picker choice can be valid on one host and unavailable on another.** The settings UI can discover models on the primary machine. Admission validates them for the actual environment and identifies the affected phase and selection.
- **Freezing selections can block a later resume if a provider retires a model.** Preserve the predecessor and surface the exact rejection. Changing the global preference affects future handoffs.
- **A new frontend can build without being included in the shipped plugin.** Exercise the packaged settings page with the installed SDK and verify a saved edit reaches an actual worker in stock history.

## Migration Plan

Ship with an empty preference namespace. New starts capture stock’s effective inherited selections at admission when stock accepts them explicitly. Older records migrate lazily on a qualifying owner resume with the same explicit acceptance check. If rollback is needed, settle open handoffs created with the new format before reinstalling a version that assumes a single pinned provider.
