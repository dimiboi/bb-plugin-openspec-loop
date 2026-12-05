# Design

## Context

See proposal.md for why. Today Loop's facts live in four places:

- `openspec/specs/openspec-change-loop/spec.md` is the normative source: 39 requirements and 203 scenarios in one capability.
- `skills/openspec-loop/SKILL.md` is executable instructions. The parent agent follows it, and the Archive worker reads it to locate `archive.mjs`. The stock matrix exercises it.
- In code, `src/cli.ts` exports `registration.commands[].usage` for every command. The `status` object returned in `src/loop.ts` (the `report` function) defines the status JSON. `src/workflow.ts` defines the worker selection, phase prompts and the eight-round limit. `server.ts` exposes the `openspec_loop_phase` tool only to workers that originate from Workflows.
- `README.md` retells all of these in prose.

`npm test` runs `tests/*.test.ts` with Node's test runner. `tests/fixtures/workflow-harness.ts` can start a handoff and return a real status object without a BB server.

## Goals / Non-Goals

**Goals:**

- Progressive disclosure. Every reader starts at `README.md`, which states what Loop does and maps questions to pages. Each page opens with one line saying when to read it, so an agent can decide from the map and that line alone.
- One home per fact:
  - The spec owns rules. Guides describe behaviour and link to the governing requirement heading.
  - Reference pages own lookup facts taken from code.
  - Concepts owns the vocabulary.
- Mechanical detection of the drift that matters most: missing command usages, missing status fields and broken links.

**Non-Goals:**

- Changing `SKILL.md`, the CLI, the status shape or any runtime behaviour.
- Adding a spec requirement for the status JSON. The status contract stays in `docs/reference/status.md`, with code as the source of truth.
- Generating docs from code, adding a docs site or adding dependencies.
- An `AGENTS.md`. Coding agents working on the repo use `CONTRIBUTING.md` through the README map.

## Decisions

### Page hierarchy

```
README.md                      entry, requirements, quickstart, lifecycle, doc map
PLUGIN_OVERVIEW.md             marketplace listing, mirrors the README opening
CONTRIBUTING.md                architecture, spec map, dev setup, tests, timing policy
docs/concepts.md               glossary and handoff states
docs/guides/start.md
docs/guides/follow-progress.md
docs/guides/review-repair-resume.md
docs/guides/close-out.md
docs/reference/cli.md
docs/reference/status.md
docs/reference/phases.md
```

Guides follow the owner's path through a run, so a reader with a question at one stage opens one page. References are tables to look up, not prose to read through.

Alternatives considered:

- **One page per spec requirement.** Rejected: 39 pages that mirror the spec add nothing a reader cannot get from the spec itself.
- **A single long README with a table of contents.** Rejected: it still forces agents to load everything.

### Guide-to-requirement mapping

Each guide ends with a "Spec" list of links to requirement headings. Each requirement is linked from at least one page.

| Page | Requirements |
| --- | --- |
| `start.md` | Explicit handoff from exploration; Supported planning and implementation locations; Explicit intake of an existing plan; Ownership and review of a handed-off plan; Worktree ownership boundary; Supported BB runtime; Worker permissions; Stock workflow execution; Server-side stock CLI launch; Stock CLI invocation context and errors |
| `follow-progress.md` | Parent returns after a bound workflow launch; Failure attribution in parent status; Worker thread titles at creation |
| `review-repair-resume.md` | Independent plan review; Independent implementation verification; Decisions in the change thread; Run control and recovery; OpenSpec skill selection by worker phase; Verification findings across repair rounds; Direct Verify from accepted Apply evidence; Owner acceptance of one missing command exit; Owner-visible recovery action after a failed Verify |
| `close-out.md` | Native verified archive; Interrupted native archive; Main-spec proof across host RPC; Owner-visible closeout disposition; Archive worker's next action; Owner closure of a settled handoff; Durable owner-closed reporting; Exact abandonment of an unbound initial submission |
| `concepts.md` (Settlement) | Writer settlement before checkout release; Complete worker discovery for checkout release; Background task identification during settlement; Worker turn coverage for settlement; Stock dispatch coverage for settlement; Final terminal-session inventory for settlement; Settlement of unresolved corrective sends; Settlement of automatic same-worker retries; Settlement of stock restart continuations |

Settlement is shared by resume, close and archive release, so it is explained once in concepts.md. The guides link there.

### What moves where from the current README

- Requirements and the BB version gate: stated once in README, with details in `start.md`. Repeated version statements are removed.
- The phase table: moves to `reference/phases.md`. The README keeps a one-line lifecycle.
- Monitoring and the completion notice: move to `follow-progress.md`.
- Stop, answer, resume, `--verify-only` and missing-exit acceptance: move to `review-repair-resume.md`.
- Closeout outcomes, `resolve`, `close`, `--abandon-unbound` and `legacy`: move to `close-out.md`.
- Status field lists scattered through prose: move to `reference/status.md` as one table, adding the fields the README never mentions:
  - fields: `state`, `phase`, `child`, `stockResult`, `latest`, `decision`, `active`, `archive`, `lastAction`, `processes`, `handoff`, `submit`;
  - `stockStatus` uses stock run status when history is available. Loop supplies `unavailable`, `submission-pending` or `submission-outcome-unknown` otherwise. `state` inherits `stockStatus` unless Loop reports `owner-closed`, `archived` or `resolved`. Document Loop-defined values from `report` and stock pass-through separately using the stock contract in `src/stock.ts` and observed examples from fixtures or captured stock output. The stock contract accepts a string, so examples do not define an exhaustive enum.
  - Classify each field by serialized presence and nullability. For example, `checkoutReleased` is always present in a report, `settlement` is omitted when undefined, and `runPhase` may be null when stock reports a null phase. Describe when conditionally added fields appear and how report fallbacks affect whether a stock null survives.
- CLI details: move to `reference/cli.md`, including that `status` without an ID returns the newest handoff recorded for the owning parent, including a closed handoff if it is newest, or JSON `null` if that parent has no handoff. `--workflow` is accepted as a hint only. The `phase` command and the `openspec_loop_phase` tool are marked as internal to Workflows workers.
- Development and verification timing: move to `CONTRIBUTING.md`. The "earlier run took 429 ms" history is dropped, since it describes one past run, not a policy.

### Writing for both people and agents

- Each page starts with an H1 and one sentence beginning "Read this when…".
- Pages use short sections, tables for lookups and fenced commands that can be copied as written.
- Concepts terms are linked on first use in each guide.
- Pages use relative links only, so they resolve on GitHub and in a local checkout.

### Drift test (`tests/docs.test.ts`)

The test checks four things.

1. **CLI.** Every `registration.commands[].usage` string from `src/cli.ts` appears verbatim in `docs/reference/cli.md`.
2. **Status.** It starts a handoff with `harness(t)` and `api.start("parent", request)`, then reads `api.status("parent", handoff)`. Every key of the returned object must appear as `` `key` `` in `docs/reference/status.md`. `Object.keys` on the report object discovers potential fields, including keys with `undefined` values that JSON serialization omits. The fields added only conditionally (`recovery`, `submissionBlocker`, `ownerClosure`) are listed explicitly in the test.
3. **Links.**
   - Every relative Markdown link in `README.md`, `CONTRIBUTING.md`, `PLUGIN_OVERVIEW.md` and `docs/**/*.md` must resolve to an existing file.
   - A link with a `#fragment` into the spec must match a heading slug. The slug follows GitHub's rules: lowercase, drop characters other than letters, digits, spaces and hyphens, then replace spaces with hyphens. For example, "Archive worker's next action" becomes `requirement-archive-workers-next-action`.
4. **Spec coverage.** Every `### Requirement:` heading in `openspec/specs/openspec-change-loop/spec.md` is the target of at least one link from `docs/`. A newly archived requirement then fails the test until a page links it.

Exercise link rejection with controlled inputs containing a missing relative target and an invalid spec anchor. Exercise coverage with a controlled unlinked requirement. Check the diagnostics for each case and confirm the settled documentation passes all checks.

The test uses only `node:test`, `node:fs` and the existing harness, with no new dependency.

Alternatives considered:

- **Parse `src/loop.ts` source for keys.** Rejected: it breaks whenever the code is reformatted, whereas a real status object is exact.
- **Generate the reference pages from code.** Rejected: it adds a build step and still needs hand-written descriptions.

## Risks / Trade-offs

- [The test only checks that names are present, not that descriptions are correct] → Descriptions are reviewed against code once during this change. Later behaviour changes are caught by the spec and the stock matrix, not by this test.
- [Dispositions, Loop-defined status values, stock pass-through and recovery kinds are not checked mechanically] → Verify Loop-defined values against `src/loop.ts` and verify stock pass-through against the stock contract and fixture or captured output evidence during this change.
- [A new conditionally added status field could slip past the explicit list] → The test comment names the `report` function in `src/loop.ts` as the place to look.
- [`SKILL.md` keeps its own copies of status field names] → It is out of scope. If it diverges from `status.md`, the stock matrix covers its behaviour.
- [The GitHub slug rule is approximated] → Spec headings currently contain only letters, digits, spaces, hyphens and one apostrophe, all of which the rule handles.

## Migration Plan

This is a documentation-only change. Rollback is reverting the commit. Existing links into `README.md` still resolve to the file, though not to the old section anchors.
