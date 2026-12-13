# Design

## Context

`tests/stock-integration.py` already owns process groups, private ports and storage, CLI calls, plugin packaging and disposable project creation. Its `fresh` case uses a scripted ACP parent, controllable workers and a native archive counter. The parent writes fixture events describing its own behavior. Those events cannot independently establish what a real parent does after a wake-up. The production parent skill also has a specific completion contract for Loop handoffs.

## Goals / Non-Goals

Give a second Python caller the same disposable-instance lifecycle and a reproducible repository. Keep the shared code independent of the number and order of workflow phases. Production completion handling, fault injection for lost results, and decisions about Loop's future dispatch architecture belong to later experiments.

## Decisions

1. **Extract the common lifecycle at its existing owner.** Put the reusable context manager and instance-scoped CLI access under `tests/`. Reuse the stock runner's process cleanup, readiness checks, isolated BB environment and packaging. Allow callers to select package source and seed project files. Leave scripted agent configuration, source instrumentation, restarts specific to individual cases and assertions with their callers. A second launcher would duplicate handling of partial startup. Moving the entire stock matrix to a new scenario framework would obscure the extraction regression.

2. **Use a prepared plan as the scripted control.** Add a small versioned Node CLI fixture with one existing plain-text invocation and its test. A prepared OpenSpec plan asks for a JSON flag. Two fresh runs must receive identical baseline contents. Against the explicitly selected package, scripted workers exercise the existing Loop entry, phase and archive paths. The driver invokes both CLI modes and inspects the archive, canonical spec and release status. Use `greet Ada` with expected stdout `Hello, Ada!\n`, and `greet --json Ada` with a parsed object whose sole field is `message` with value `Hello, Ada!`. The brief-to-plan intake experiment needs a different starting condition.

3. **Probe the BB wake-up mechanism directly.** Provide two fixture workflows with one child each. The single initial assignment asks the parent to launch the first, end its turn, then launch the second on the first run's BB completion notice. The first child produces a greeting result in the fixture checkout, and the second independently reads and checks it. An external fixture barrier holds the first child before completion until the driver observes the parent turn end. Releasing this barrier is a recorded test event and sends no parent message. Verify ordering from BB turn and workflow history, and verify the fixture result separately. Using the production Loop skill here would test its current instruction to report completion instead of isolating BB's continuation mechanism.

4. **Bound the live observation.** Expose the probe as a separate opt-in command. Use Codex `gpt-6-luna` at medium reasoning for the parent and low for the simple child tasks, with ordinary service and no automatic model upgrade. Resolve selections and verify provider access inside the disposable instance before launching. Use the locally installed Codex CLI and its existing ChatGPT sign-in. Resolve the provider executable and native Codex home before isolating the trial. Give BB its own HOME, data directory and checkout, then let the local Codex provider use its existing Codex home for authentication and normal session activity. Only the opt-in live trial uses this context. Check login through the client's status command in the effective provider environment and verify the requested selection in the disposable BB catalog. An unavailable executable, login or selection yields a blocked result before dispatch. The driver never opens, copies or links credential files, forwards API keys, or records authentication output. Validate the two workflow sources, authorize one call per source, watch for extra dispatches and stop the trial on excess work or timeout. Count all observed calls and parent turns, including unexpected ones. The child budget bounds the intended work and does not promise a monetary ceiling.

5. **Observe from outside the parent.** Write a small JSON report to a caller-selected directory outside the temporary root. Fingerprint the fixture inputs and actual selected package contents (including local edits) and identify the installed BB version. Read parent turn boundaries and notices from BB, child selections from stock history, and assertions from the driver. Identify scenario controls separately from any post-handoff answer, resume or nudge. Preserve partial observations before removing scratch data. Keep transcripts, auth configuration and machine-specific details out of shareable summaries. An unavailable usage figure is distinct from zero.

## Risks / Trade-offs

- A short first call can finish before the parent yields. The bounded fixture barrier orders those events and captures a diagnostic if the parent keeps waiting.
- A qualified model may ignore the second step. Report the observed failure with its last event. A behavioral failure is a valid experimental observation. Missing model access or absent event evidence leaves the question untested.
- A report assembled by polling mutable Loop status could accidentally advance reconciliation. Prefer stock history, thread events and disk assertions for passive observation. Record any scenario action that can advance a handoff and identify its caller.
- Extracting setup could break special stock cases that customize the daemon or runtime. Preserve their setup controls and run the stock matrix after the focused extraction checks.

## Migration Plan

Move the stock caller to the shared lifecycle, verify `fresh`, then add the scripted greeting caller and opt-in live probe. Test support and contributor documentation can be reverted together without changing installed handoffs.
