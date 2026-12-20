import assert from "node:assert/strict";
import test from "node:test";
import { resolvePickerRoute, type PickerHost, type PickerProject } from "../src/picker-routing.ts";

const host = (id: string, status = "connected", type = "persistent"): PickerHost =>
  ({ id, name: `Host ${id}`, status, type });
const project = (id: string, sources: [string, boolean][]): PickerProject =>
  ({ id, sources: sources.map(([hostId, isDefault]) => ({ hostId, isDefault })) });

test("a project's default source host wins over the primary host", () => {
  assert.deepEqual(
    resolvePickerRoute("p1", [project("p1", [["h2", false], ["h1", true]])], "h3", [host("h1"), host("h2"), host("h3")]),
    { hostId: "h1", name: "Host h1", fromProject: true });
});

test("the first source is used when none is the default", () => {
  assert.deepEqual(
    resolvePickerRoute("p1", [project("p1", [["h2", false], ["h1", false]])], "h3", [host("h1"), host("h2"), host("h3")]),
    { hostId: "h2", name: "Host h2", fromProject: true });
});

test("a project with no sources falls back to the primary host", () => {
  assert.deepEqual(
    resolvePickerRoute("p1", [project("p1", [])], "h3", [host("h1"), host("h3")]),
    { hostId: "h3", name: "Host h3", fromProject: false });
});

test("a project source host BB no longer lists falls back", () => {
  assert.deepEqual(
    resolvePickerRoute("p1", [project("p1", [["gone", true]])], "h3", [host("h3")]),
    { hostId: "h3", name: "Host h3", fromProject: false });
});

test("a disconnected listed source host falls through", () => {
  assert.deepEqual(
    resolvePickerRoute("p1", [project("p1", [["h1", true]])], null, [host("h1", "disconnected"), host("h2")]),
    { hostId: "h2", name: "Host h2", fromProject: false });
});

test("the primary host is chosen for All projects", () => {
  assert.deepEqual(
    resolvePickerRoute(null, [project("p1", [["h1", true]])], "h3", [host("h1"), host("h3")]),
    { hostId: "h3", name: "Host h3", fromProject: false });
});

test("an unlisted or disconnected primary falls through to the first connected persistent host", () => {
  assert.deepEqual(
    resolvePickerRoute(null, [], "gone", [host("h1"), host("h2")]),
    { hostId: "h1", name: "Host h1", fromProject: false });
  assert.deepEqual(
    resolvePickerRoute(null, [], "h9", [host("h9", "disconnected"), host("h1")]),
    { hostId: "h1", name: "Host h1", fromProject: false });
});

test("no primary host picks the first connected persistent host, skipping disconnected and ephemeral", () => {
  assert.deepEqual(
    resolvePickerRoute(null, [], null, [host("e1", "connected", "ephemeral"), host("d1", "disconnected"), host("h1")]),
    { hostId: "h1", name: "Host h1", fromProject: false });
});

test("null when nothing qualifies", () => {
  assert.equal(resolvePickerRoute(null, [], null, []), null);
  assert.equal(resolvePickerRoute(null, [], "h1", [host("h1", "disconnected"), host("e1", "connected", "ephemeral")]), null);
  assert.equal(resolvePickerRoute("p1", [project("p1", [["gone", true]])], null, [host("e1", "connected", "ephemeral")]), null);
});
