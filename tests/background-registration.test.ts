import assert from "node:assert/strict";
import { test } from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { registerBackground } from "../server.ts";

function fixture(involved = true) {
  let passes = 0;
  let running: Promise<void> | undefined;
  const release: (() => void)[] = [];
  const api = {
    // Single flight: a call during a pass returns that pass.
    reconcile: () => running ??= new Promise<void>(resolve => release.push(() => { running = undefined; passes++; resolve(); })),
    involves: (...ids: (string | null | undefined)[]) => involved && ids.includes("thr_fixture_parent"),
  };
  const services: { name: string; start(signal: AbortSignal): void | Promise<void> }[] = [];
  const schedules: { name: string; cron: string; fn: () => void | Promise<void> }[] = [];
  const listeners: { event: string; handler: (event: any) => void }[] = [];
  const bb = {
    background: {
      service: (name: string, service: { start(signal: AbortSignal): void | Promise<void> }) => services.push({ name, ...service }),
      schedule: (name: string, cron: string, fn: () => void | Promise<void>) => schedules.push({ name, cron, fn }),
    },
    events: { on: (event: string, handler: (event: any) => void) => listeners.push({ event, handler }) },
  } as unknown as BbPluginApi;
  registerBackground(bb, api);
  return { services, schedules, listeners, finish: () => release.splice(0).forEach(done => done()), passes: () => passes };
}
const settled = (id: string, parent: string | null = null) =>
  ({ thread: { id, parentThreadId: parent, lifecycleOwnerThreadId: parent } });

test("the startup service, the minute schedule and the settled listener each reach one single-flight pass and are disposed", async () => {
  const { services, schedules, listeners, finish, passes } = fixture();
  assert.equal(services.length, 1);
  assert.deepEqual(schedules.map(({ cron }) => cron), ["* * * * *"]);
  assert.deepEqual(listeners.map(({ event }) => event), ["experimental_thread.settled"]);
  const abort = new AbortController();
  let stopped = false;
  const serving = Promise.resolve(services[0].start(abort.signal)).then(() => { stopped = true; });
  void schedules[0].fn();
  listeners[0].handler(settled("thr_fixture_worker", "thr_fixture_parent"));
  listeners[0].handler(settled("thr_fixture_parent"));
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(passes(), 1);
  assert.equal(stopped, false);
  abort.abort();
  await serving;
  assert.equal(stopped, true);
});

test("a settled thread that no open handoff involves starts no pass", async () => {
  const { listeners, finish, passes } = fixture(false);
  listeners[0].handler(settled("thr_fixture_other"));
  finish();
  assert.equal(passes(), 0);
});
