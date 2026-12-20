# Design

## Context

`PhaseSettings` in `app.tsx` renders BB's `experimental_ProviderModelPicker` without a `routing` prop. `choose()` calls `sdk.providers.list()` and `sdk.providers.models({ providerId })` without a host. BB resolves all three through its primary host. The primary host is the machine whose host id the server records in its own data directory, and it exists only when a host daemon runs alongside the server. When it is missing, BB's provider lookup throws `host_unavailable` ("Local host daemon is not initialized"). Provider discovery then falls back to built-in catalogs, and Pi has none (see proposal.md, Why).

When BB places a new thread in a project, it uses the host of that project's default checkout, then the first checkout, then the primary host. Worker dispatch is not affected: `src/worker-preferences.ts` already looks up catalogs by the handoff's `environmentId`.

The SDK already exposes everything needed:

- The picker's `routing` prop takes `{ kind: "host", hostId }`, `{ kind: "environment", environmentId }`, or `{ kind: "project", projectId }`; project routing uses the machine new threads in that project default to, as decided by the server.
- `sdk.providers.list({ hostId })` and `sdk.providers.models({ hostId, projectId?, providerId })`. With `projectId`, BB resolves the project's checkout on that host.
- `sdk.system.config()` returns `primaryHostId`, which is null when there is no primary host.
- `sdk.hosts.list()` returns each host's `id`, `name`, `status` (`connected` or `disconnected`) and `type` (`persistent` or `ephemeral`).
- `sdk.projects.list()`, already called by the page, returns each project's `sources` with `hostId` and `isDefault`.

## Goals / Non-Goals

**Goals:**
- The settings picker lists the same machine's catalog that a new thread in that scope would use, on servers with or without a primary host.
- Keep the decision pure and unit-tested, following the existing `src/pick-guard.ts` and `src/preference-equality.ts` pattern.

**Non-Goals:**
- Letting the user choose the machine in settings.
- Workspace-specific catalogs in settings. The picker routes by project, host or environment, not by workspace folder, so a catalog that depends on the project's folder may still offer a model the environment rejects; launch-time validation catches that (Risk 1). `choose()` also passes the project.
- Any change to saved preferences, inheritance or handoff dispatch.
- Changing BB's primary-host fallback upstream.

## Decisions

**1. One pure resolver, `src/picker-routing.ts`.** It takes the scope's project id (or null), the projects with their sources, `primaryHostId` and the host list, and returns `{ hostId, name, fromProject }` or null. The rule, in order:
1. In a project scope: the host of the source marked `isDefault`, else the first source, provided BB lists that host and it is `connected`. A listed but disconnected checkout host does not count: it cannot supply a catalog, so the search falls through. A project with no sources falls through the same way.
2. `primaryHostId`, if BB lists that host and it is `connected`. An unlisted or disconnected primary falls through.
3. The first host BB lists with `status: "connected"` and `type: "persistent"`.
4. Null.

The result also carries whether step 1 supplied it (`fromProject`), so the page can pass `{ kind: "project", projectId }` routing and let the server resolve the checkout, and fall back to `{ kind: "host", hostId }` routing when steps 2–3 supplied the host. This is the same order BB uses to place a thread, so settings and threads agree. *Alternative:* omit routing when a primary host exists and route only as a fallback. Rejected: two code paths, and the page could not name the machine.

**2. One route per scope, not per row.** All rows in a scope share the resolved host. The page shows it once, as a settings message under Scope: "Models from <host name>". *Alternative:* a meta line on every row. Rejected as noise, since every row would repeat the same name.

**3. Fall back on ephemeral hosts only at step 3.** A project checkout on any listed, connected host counts at step 1, because that is where its threads run. For the server-wide fallback, ephemeral hosts are skipped, because they come and go.

**4. No machine leaves the picker unrouted.** When the resolver returns null, the page shows "No connected machine can supply models" and renders the picker without `routing`, so BB still shows its own error inside it. Saved rows, **x** and the rest of the page keep working.

**5. Load hosts and config once, beside projects.** `sdk.system.config()` and `sdk.hosts.list()` join the existing `Promise.all` that already loads settings and projects. A failure sets the existing `readError`, just as a project list failure does. The resolver re-runs when the scope changes. *Alternative:* subscribe to host connection changes. Deferred: reopening settings is enough for now.

## Risks / Trade-offs

- [A provider's catalog depends on the project folder] → Project routing (`{ kind: "project", projectId }`) asks the server to resolve the project's checkout, so the picker and `choose()` see the same catalog a new thread would. If the picker still offers a model the environment rejects, launch-time validation in `worker-preferences.ts` catches it before dispatch.
- [Several connected hosts and no primary host] → "First connected persistent host" is arbitrary but visible, because the page names it. A project scope uses that project's own host.
- [The page holds a stale host list while open] → A host that disconnects during the session shows BB's error in the picker until settings are reopened.

## Migration Plan

None. No stored data changes. On servers with a primary host, the routed host equals today's implicit one.
