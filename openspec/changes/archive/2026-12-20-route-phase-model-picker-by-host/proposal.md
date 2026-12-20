# Proposal

## Why

The Phase models settings cannot list Pi models when the BB server runs without a host daemon of its own, for example when the server and its only host daemon run in separate containers. Threads in the same install use Pi without trouble. The settings picker omits routing, so BB looks up the server's primary host, finds none and reports "Local host daemon is not initialized". Codex and Claude still show models because BB falls back to their built-in catalogs. Pi has no built-in catalog, so its tab stays empty. The **Choose** button makes the same host-less lookup. Settings should list the same models as the thread picker on every BB layout.

## What Changes

- The Phase models picker reads its catalog from a machine chosen the way BB places a new thread:
  - **In a project scope:** the host of the project's default checkout.
  - **In All projects, or for a project without a usable checkout host:** BB's primary host when it has one, otherwise the first connected persistent host.
- Settings name the machine whose models the picker shows, and say so plainly when no machine is connected.
- **Choose** looks up providers and the default model on that same machine. In a project scope it passes the project as well, so BB resolves that project's checkout.
- Saved preferences, their format, inheritance and handoff dispatch stay as they are. Workers already validate selections in their pinned environment.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: adds the "Phase model settings catalog machine" requirement, which states which machine supplies the settings catalog and how settings behave on a server without a primary host. "Per-project phase model preferences" is unchanged.

## Impact

- `app.tsx`: the `PhaseSettings` picker and `choose()` gain host routing and a line naming the machine.
- A new pure resolver in `src/` that picks the routing host from projects, hosts and the primary host, with a unit test in `tests/`.
- `docs/guides/start.md`, under "Choose phase models": which machine's models appear.
- `tests/bb_test_instance.py` and `tests/stock-integration.py`: an opt-in disposable instance whose host daemon keeps its own data dir, so BB has no primary host, plus stock checks for both layouts.
- SDK calls used: `sdk.system.config()` for `primaryHostId`, `sdk.hosts.list()`, project `sources` from `sdk.projects.list()`, and the picker's existing `routing` prop. No new dependencies.
