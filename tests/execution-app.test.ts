import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { test, type TestContext } from "node:test";
import { createWindow } from "domino";
import { act, createElement, Fragment, isValidElement, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { QueryClient } from "@tanstack/react-query";
import { createRpcQueryHooks } from "@get-bb/plugin-sdk/internal/rpc-query-host";
import type { ExperimentalThreadActionTabProps, PluginAppBuilder, PluginPendingInteractionProps } from "@get-bb/plugin-sdk/app";
import { closeoutRows, type CloseoutRow } from "../src/closeout.ts";
import { deliveryView } from "../src/execution-ui.ts";
import type { DecisionOpening, Record as Handoff } from "../src/handoffs.ts";
import { headings, loopRunTabId, loopUiRpcContract, type Heading, type LoopDeliveryView, type LoopRunView } from "../src/ui-contract.ts";

const owner = "thr_fixture_parent";
const worker = "thr_fixture_worker";
const earlyId = "loop_12345678-4321-4321-8321-123456789abc";
const laterId = "loop_12345678-4321-4321-8321-123456789abd";
const handoffId = earlyId.slice(5);
const completed: LoopRunView = {
  continuation: "explicit", handoffId, callId: "review-call", attempt: "review-attempt",
  heading: "Review", from: null, recheck: false, launch: null,
  runId: earlyId, change: "feature", phase: "Review", title: "Review: feature", state: "completed", active: false, canStop: false,
  workerId: worker, reservedAt: 1, startedAt: 2, finishedAt: 1002, outcome: "next", blocker: null, closeout: null,
  diagnostic: null, cancellation: null, workerDeleted: false, clearanceRefused: false,
};
const running: LoopRunView = {
  ...completed, runId: laterId, callId: "apply-call", attempt: "apply-attempt", phase: "Apply", heading: "Apply",
  title: "Apply: feature", active: true, canStop: true, state: "running", startedAt: Date.now(), finishedAt: null, outcome: null,
};

type Summary = LoopDeliveryView["phases"][number];
// The four headings around the current one: earlier ones done, later ones planned.
function strip(current: Heading, overrides: Partial<Record<Heading, Partial<Summary>>> = {}): Summary[] {
  return headings.map((phase, index) => ({
    phase, outcome: null, planned: index > headings.indexOf(current) ? [phase] : [],
    status: index < headings.indexOf(current) ? "done" : index === headings.indexOf(current) ? "active" : "planned",
    ...overrides[phase],
  }));
}

function delivery(current: LoopRunView, history = [current], phases = strip(current.heading)): LoopDeliveryView {
  return {
    current, selected: current, history,
    nextCursor: null, incomplete: false, hold: "delivery", decision: null,
    disposition: "pending", checkoutReleased: false, phases,
  };
}

test("Loop delivery preview, composer and action tab", async t => {
  // Capture the actual handlers from JSX before React's static renderer removes them.
  // For a local disclosure, trigger one update in the rendering component.
  // The Stop race below uses a mounted panel to keep state across refreshes.
  let activate: string | undefined;
  const buttons: { label: string; click: () => void }[] = [];
  function click(label: string, index = 0) {
    const button = buttons.filter(button => button.label === label)[index];
    assert.ok(button, "Missing button " + label);
    button.click();
  }
  Object.defineProperty(globalThis, "__testJsx", {
    configurable: true,
    value: {
      Fragment,
      createElement(tag: string, props: { "aria-label"?: string; onClick?: () => void }, ...children: ReactNode[]) {
        // The static renderer does not reconcile siblings. Duplicate action keys
        // left extra Stop buttons mounted after a real BB panel refreshed.
        if (children.length > 1) {
          const keys = children.flatMap(child => isValidElement(child) && child.key != null ? [child.key] : []);
          assert.equal(new Set(keys).size, keys.length, "delivery controls need distinct sibling keys");
        }
        if (tag === "button" && props.onClick) {
          const label = props["aria-label"] ?? String(children[0]).trim();
          buttons.push({ label, click: props.onClick });
          if (label === activate) {
            activate = undefined;
            props.onClick();
          }
        }
        return createElement(tag, props, ...children);
      },
    },
  });
  t.after(() => Reflect.deleteProperty(globalThis, "__testJsx"));
  // Node's test runner strips .ts but does not transform JSX. Use the project's TypeScript for the app modules.
  const sourceRoot = new URL("../", import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(sourceRoot) && !context.parentURL.includes("/node_modules/") &&
          specifier.startsWith(".") && ["", ".js"].includes(extname(specifier))) {
        const path = new URL(specifier.replace(/\.js$/, ""), context.parentURL);
        for (const extension of [".ts", ".tsx"]) {
          const candidate = new URL(path.href + extension);
          if (existsSync(candidate)) return next(candidate.href, context);
        }
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url === new URL("../src/execution-app.css", import.meta.url).href)
        return { format: "module", source: "", shortCircuit: true };
      if (!url.startsWith(sourceRoot) || url.includes("/node_modules/") || !url.endsWith(".tsx"))
        return next(url, context);
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.React, jsxFactory: "__testJsx.createElement",
          jsxFragmentFactory: "__testJsx.Fragment", module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    },
  });
  t.after(() => hooks.deregister());

  type Directive = Parameters<PluginAppBuilder["slots"]["messageDirective"]>[0];
  type Tab = Parameters<PluginAppBuilder["slots"]["experimental_tab"]>[0];
  type Composer = Parameters<PluginAppBuilder["composer"]["customize"]>[0];
  type Interaction = Parameters<PluginAppBuilder["slots"]["pendingInteraction"]>[0];
  const interactions: Interaction[] = [];
  const directives: Directive[] = [];
  const tabs: Tab[] = [];
  const customizations: Composer[] = [];
  const { default: app } = await import("../app.tsx");
  app.setup({
    composer: { customize: (customization: Composer) => customizations.push(customization) },
    slots: {
      pendingInteraction: (item: Interaction) => interactions.push(item),
      messageDirective: (directive: Directive) => directives.push(directive),
      experimental_tab: (tab: Tab) => tabs.push(tab),
      settingsSection: () => {},
    },
  } as unknown as PluginAppBuilder);
  assert.deepEqual(directives.map(directive => directive.id), ["openspec-loop-preview"]);
  assert.deepEqual(tabs.map(tab => tab.id), ["openspec-loop-run"]);
  const banners = customizations.flatMap(customization => customization.banners ?? []);
  assert.deepEqual(banners.map(banner => banner.id), ["deliveries"]);

  type Selector = { ownerThreadId?: string; handoffId?: string; runId?: string; threadId?: string; cursor?: string };
  const reads: { method: string; input: Selector }[] = [];
  const opens: unknown[] = [];
  const navigated: string[] = [];
  let rows: CloseoutRow[] = [];
  let value = delivery(running, [completed, running]);
  let nextPage: LoopDeliveryView | undefined;
  let loadingPage = false;
  let error = false;
  let panelAvailable = true;
  Object.defineProperty(globalThis, "window", {
    configurable: true, value: { setInterval, clearInterval },
  });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  const mutations: unknown[] = [];
  t.beforeEach(() => { activate = undefined; mutations.length = 0; });
  let stopReply = async () => ({ cancellationRecorded: true });
  let compact = false;
  const runtime = {
    experimental_useQuestionFormHost: () => ({ density: compact ? "compact" : "default", promptShownAbove: compact ? question : null }),
    experimental_useRpcMutation: ({ method }: { method: string }) => ({
      mutate: async (input: unknown) => { mutations.push({ method, input }); return stopReply(); },
    }),
    useBbNavigate: () => ({ toThread: (id: string) => navigated.push(id) }),
    experimental_useAppPanel: () => ({ openTab: (options: unknown) => { opens.push(options); return panelAvailable; } }),
    useComposer: () => ({ scope: { kind: "thread", threadId: owner } }),
    experimental_Icon: () => null,
    experimental_CollapsibleStackCard: ({ children }: { children: ReactNode }) => createElement("aside", null, children),
    experimental_useRpcQuery: ({ contract, method, input }: { contract: unknown; method: string; input: Selector }) => {
      reads.push({ method, input });
      if (method === "closeout") {
        assert.deepEqual(input, { threadId: owner });
        return { data: { rows }, error };
      }
      assert.equal(contract, loopUiRpcContract);
      assert.equal(method, "loopDeliveryView");
      // The view never selects an attempt. It follows current work and pages through the chain.
      assert.equal(input.runId, undefined);
      if (input.cursor !== undefined) return {
        data: loadingPage ? undefined : { delivery: nextPage ?? null }, isFetching: loadingPage, refetch: async () => {}, error,
      };
      return { refetch: async () => {}, data: { delivery: input.ownerThreadId === owner && input.handoffId === handoffId
        ? value : null }, error };
    },
  };
  Object.defineProperty(globalThis, "__bbPluginRuntime", {
    configurable: true, value: { react: { createElement }, pluginSdkApp: runtime },
  });
  t.after(() => Reflect.deleteProperty(globalThis, "__bbPluginRuntime"));

  function render(component: unknown, props?: Record<string, unknown>) {
    buttons.length = 0;
    return renderToStaticMarkup(createElement(component as ComponentType, props)).replaceAll("<!-- -->", "");
  }
  const banner = () => render(banners[0].component);
  const preview = (handoff = handoffId, threadId = owner) =>
    render(directives[0].component, { attributes: { handoff }, message: { threadId } });
  const panel = (id = handoffId) => render(tabs[0].component, { threadId: owner, params: { handoffId: id } });
  // The markup of one heading's <details>, and whether it starts open.
  function section(markup: string, heading: Heading) {
    const chunk = markup.split("<details").slice(1).find(part => part.startsWith(` data-loop-phase="${heading}"`));
    assert.ok(chunk, "Missing heading " + heading);
    return { text: chunk.split("</details>")[0], open: /^[^>]*\sopen=""/.test(chunk) };
  }
  // Nothing the person reads should be an internal identifier or command.
  const identifiers = () => [earlyId, laterId, handoffId, worker, "review-call", "apply-call", "review-attempt", "apply-attempt"];
  function noIdentifiers(markup: string) {
    for (const id of identifiers()) assert.ok(!markup.includes(id), "visible identifier " + id);
    assert.doesNotMatch(markup, /bb openspec-loop|Draft inspection|Copy inspection|Select attempt|Attempt history|Follow current work/);
  }
  const question = "Which <temperature> unit should the chart use?";
  const payload = {
    handoff: handoffId, run: laterId, attempt: handoffId, decision: laterId.slice(5), change: "feature",
    phase: "Apply", call: handoffId, question, evidence: "Two stations disagree.", consequence: "This affects exports.",
    opening: handoffId, options: [
      { id: "celsius", label: "Celsius", consequence: "Keep existing units." },
      { id: "local", label: "Local units", consequence: "Convert all values." },
    ], recommended: "celsius", rationale: "Avoid rounding errors.",
  };
  const interaction = { id: "fixture-interaction", threadId: owner, title: "Decision", payload, createdAt: 1, expiresAt: null };
  await t.test("the native interaction alone shows the saved question and choices in both densities", () => {
    assert.deepEqual(interactions.map(item => item.id), ["openspec-loop-decision"]);
    const component = interactions[0].component;
    const markup = render(component, { interaction });
    for (const text of [payload.change, payload.phase, payload.evidence, payload.consequence,
      ...payload.options.flatMap(o => [o.label, o.consequence]), payload.rationale]) assert.ok(markup.includes(text));
    assert.match(markup, /Which &lt;temperature&gt;.*Celsius.*Recommended.*Local units.*Custom answer/s);
    // The delivery, run, attempt and decision identifiers bind the submission but are never shown.
    for (const hidden of [handoffId, laterId, payload.decision, "Decision details"]) assert.ok(!markup.includes(hidden), hidden);
    assert.doesNotMatch(markup, /<temperature>|checked=/);
    compact = true;
    const card = render(component, { interaction: { ...interaction, payload: { ...payload, receipt: handoffId,
      clarification: "Only for the archive?" } } });
    compact = false;
    assert.doesNotMatch(card, /temperature/);
    assert.match(card, /Only for the archive.*Custom answer/s);
    const invalid = render(component, { interaction: { ...interaction, payload: { ...payload, recommended: "unknown" } } });
    assert.match(invalid, /role="alert".*Cancel/s);
    assert.doesNotMatch(invalid, /temperature|Submit/);
  });

  await t.test("explicit input, one native submission per opening, and no state carried across openings", async t => {
    assert.ok(interactions.length);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = createWindow().document.body;
    const root = createRoot(container);
    t.after(async () => {
      await act(() => root.unmount());
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    });
    const calls: unknown[] = [];
    const show = (opening: string) => act(() => root.render(createElement(interactions[0].component, {
      interaction: { ...interaction, payload: { ...payload, opening } },
      submit: async value => { calls.push(value); }, cancel: async () => { calls.push("cancel"); },
    } satisfies PluginPendingInteractionProps)));
    const choices = () => container.querySelectorAll<HTMLInputElement>("input[type=radio]");
    // Domino's click() assumes every radio is in an HTML form. BB hosts the controls.
    const choose = (index: number) => act(() => {
      const radio = choices()[index];
      const click = container.ownerDocument.createEvent("Event");
      click.initEvent("click", true, true);
      Reflect.set(Object.getPrototypeOf(radio), "checked", true, radio);
      radio.dispatchEvent(click);
    });
    const button = (label: string) => Array.from(container.querySelectorAll("button")).find(b => b.textContent === label)!;
    const submit = () => button("Submit answer");
    await show(payload.opening);
    assert.equal(submit().disabled, true);
    assert.equal(choices().length, 3);
    await choose(1);
    assert.equal(submit().disabled, false);
    await act(() => { submit().click(); submit().click(); });
    assert.deepEqual(calls, [{ opening: payload.opening, option: "local" }]);
    const opening = laterId.slice(5);
    await show(opening);
    assert.equal(submit().disabled, true);
    await choose(2);
    const enter = (value: string) => act(() => {
      const area = container.querySelector("textarea")!;
      area.value = value;
      const event = container.ownerDocument.createEvent("Event");
      event.initEvent("input", true, true);
      area.dispatchEvent(event);
    });
    await enter("   ");
    assert.equal(submit().disabled, true);
    const text = "  Keep both!\nAdd a label.  ";
    await enter(text);
    assert.equal(submit().disabled, false);
    await act(() => submit().click());
    assert.deepEqual(calls[1], { opening, text });
    await show(payload.opening);
    assert.equal(submit().disabled, true);
    await act(() => button("Cancel").click());
    assert.deepEqual(calls.slice(2), ["cancel"]);
    assert.equal(mutations.length, 0);
  });

  await t.test("promotion and lost reply recovery use a single navigation-only list", () => {
    assert.equal(banner(), "");
    rows = [{ kind: "preparation", id: "fixture-preparation", change: "feature", reason: "preparation" }];
    assert.match(banner(), /Held for plan preparation/);
    assert.doesNotMatch(banner(), /fixture-preparation|bb openspec-loop|status/);
    assert.deepEqual(buttons, []);
    rows = closeoutRows([{
      id: handoffId, request: { change: "feature" }, decision: { question: "Private" }, ownerStopped: true,
    } as Handoff], []);
    const promoted = banner();
    assert.match(promoted, /feature.*Decision pending/s);
    assert.doesNotMatch(promoted, /Stopped by you|Private|preparation|Stop worker|bb openspec-loop/);
    assert.ok(!promoted.includes(handoffId));
    click("Open delivery feature");
    assert.deepEqual(opens, [{
      tab: { id: loopRunTabId, context: { kind: "thread" }, availability: "action" },
      title: "Loop · feature", params: { handoffId },
    }]);
    // The composer route used no chat message or delivery read.
    assert.ok(reads.every(read => read.method === "closeout"));
    assert.match(panel(), /Running.*Implement change/s);
    const opener = (markup: string) => {
      const dom = createWindow(markup).document;
      const button = dom.querySelector<HTMLButtonElement>("header button[data-loop-open-panel]")!;
      return { label: button.getAttribute("aria-label"), text: button.textContent };
    };
    value = delivery({ ...running, change: "second-feature" });
    assert.deepEqual(opener(preview()), { label: "second-feature · Open in right panel", text: "second-feature" });
    value = delivery(running, [completed, running]);
    assert.deepEqual(opener(preview()), { label: "feature · Open in right panel", text: "feature" });
    click("feature · Open in right panel");
    assert.deepEqual(opens[1], opens[0]);
    assert.equal(panel("wfr_other"), '<p role="alert">Open a Loop delivery from its preview or progress card.</p>');
    rows = [];
    assert.equal(banner(), "");
  });

  await t.test("the initial Review shows the whole delivery in four headings with muted plans", () => {
    const reviewing: LoopRunView = { ...completed, state: "running", active: true, canStop: true, finishedAt: null,
      outcome: null, startedAt: Date.now(), modelLabel: "Opus 5.5" };
    value = delivery(reviewing);
    for (const markup of [preview(), panel()]) {
      assert.match(markup, /aria-label="Delivery progress".*Review · In progress.*Apply · Planned.*Verify · Planned.*Archive · Planned/s);
      assert.deepEqual([...markup.matchAll(/data-loop-phase="([^"]+)"/g)].map(match => match[1]), headings);
      assert.equal((markup.match(/<summary\b/g) ?? []).length, 1);
      assert.equal((markup.match(/data-loop-state=/g) ?? []).length, 1);
      assert.match(markup, /sr-only">Review · In progress/);
      assert.equal(section(markup, "Review").open, true);
      for (const [phase, task] of [["Apply", "Implement change"], ["Verify", "Check implementation"], ["Archive", "Archive change"]]) {
        const text = markup.match(new RegExp(`<div data-loop-phase="${phase}"[^>]*>(.*?)</div>`, "s"))?.[1] ?? "";
        assert.match(text, new RegExp(`${task}.*Planned`, "s"));
        // A plan is only a label: no worker, link, timer or speculative repair.
        assert.doesNotMatch(text, /Open worker|Stop worker|Elapsed time|Repair|Revise/);
      }
      assert.match(section(markup, "Review").text, /Running.*Review plan.*<small data-loop-outcome="true"[^>]*>Opus 5\.5<\/small>/s);
      assert.doesNotMatch(section(markup, "Review").text.split("</summary>")[1], />Running</);
      assert.doesNotMatch(markup, /Repair|Revise|Review: feature/);
      noIdentifiers(markup);
    }
    assert.doesNotMatch(preview(), /Stop worker/);
    assert.match(panel(), /Stop worker/);
    value = delivery({ ...reviewing, outcome: "next" });
    const accepted = section(panel(), "Review");
    assert.equal(accepted.open, true);
    assert.match(accepted.text, /Running.*Review plan.*Opus 5\.5.*Passed/s);
    assert.doesNotMatch(accepted.text, /Done/);
    // A bare BB completion, or a successful result waiting for the next step, never reads as a finished delivery.
    value = delivery({ ...reviewing, state: "completed", active: false, canStop: false, outcome: null, finishedAt: 1002 });
    assert.match(panel(), /Finished · result not accepted yet/);
    assert.doesNotMatch(panel(), /agent done|Done|Waiting for parent/);
    value = delivery(completed, [completed], strip("Review", { Review: { status: "done", outcome: "next" } }));
    assert.equal(section(panel(), "Review").open, false);
    assert.match(section(panel(), "Review").text.split("</summary>")[0], /Waiting for parent/);
    value = { ...value, current: { ...completed, continuation: "granted" } };
    assert.doesNotMatch(panel(), /Waiting for parent/);
  });

  await t.test("done headings collapse to their outcome and a person's own expansion survives refresh", async t => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const current = { ...running };
    const view = (status: "active" | "done") => {
      value = delivery(current, [completed, current], strip("Apply", {
        Review: { outcome: "next" }, Apply: status === "done" ? { status, outcome: "next" } : {},
      }));
    };
    view("active");
    const collapsed = panel();
    assert.equal(section(collapsed, "Review").open, false);
    assert.match(section(collapsed, "Review").text, /1 run.*Passed/s);
    assert.equal(section(collapsed, "Apply").open, true);
    const Panel = tabs[0].component as ComponentType<ExperimentalThreadActionTabProps>;
    const container = createWindow().document.body;
    const root = createRoot(container);
    t.after(async () => {
      await act(() => root.unmount());
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    });
    const show = () => act(() => root.render(createElement(Panel, { threadId: owner, environment: null, params: { handoffId } })));
    const details = (heading: Heading) => Array.from(container.querySelectorAll("details"))
      .find(node => node.querySelector("[data-loop-phase-name]")?.textContent === heading)!;
    const toggle = (heading: Heading, open: boolean) => act(() => {
      const node = details(heading);
      node.open = open;
      const event = container.ownerDocument.createEvent("Event");
      event.initEvent("toggle", false, false);
      node.dispatchEvent(event);
    });
    await show();
    assert.deepEqual([details("Review").open, details("Apply").open, details("Verify")], [false, true, undefined]);
    await toggle("Review", true);
    await toggle("Apply", false);
    // A live refresh changes the saved phase state but not what the person chose to read.
    view("done");
    await show();
    assert.deepEqual([details("Review").open, details("Apply").open, details("Verify")], [true, false, undefined]);
    assert.match(details("Apply").querySelector("summary")?.textContent ?? "", /1 run/);
  });

  await t.test("revisions and repairs stay under Review and Verify in the order they ran", () => {
    const mark = (index: number, label: string, phase: LoopRunView["phase"], heading: Heading, extra: Partial<LoopRunView>): LoopRunView => ({
      ...completed, phase, heading, title: label + ": feature", runId: earlyId.slice(0, -1) + index,
      callId: "call-" + index, attempt: "attempt-" + index, workerId: "thr_fixture_" + index, ...extra,
    });
    const history = [
      mark(0, "Review", "Review", "Review", { outcome: "iterate" }),
      mark(1, "Revise", "Revise", "Review", { outcome: "next" }),
      mark(2, "Review", "Review", "Review", { outcome: "next", afterCorrection: true }),
      mark(3, "Apply", "Apply", "Apply", { outcome: "next" }),
      mark(4, "Verify", "Verify", "Verify", { outcome: "iterate", finishedAt: completed.startedAt! + 124_000 }),
      mark(5, "Repair", "Apply", "Verify", { outcome: "next", blocker: "permission", finishedAt: completed.startedAt! + 70_000 }),
      mark(6, "Verify", "Verify", "Verify", { outcome: "next", workerDeleted: true, afterCorrection: true }),
    ];
    value = delivery(history.at(-1)!, history, strip("Verify", {
      Review: { outcome: "next" }, Verify: { status: "done", outcome: "next", planned: [] }, Archive: { planned: ["Archive"] },
    }));
    for (const markup of [preview(), panel()]) {
      const order = (text: string, entries: string[]) => {
        let at = 0;
        for (const entry of entries) {
          const next = text.indexOf(entry, at);
          assert.ok(next >= at, `${entry} out of order`);
          at = next + entry.length;
        }
      };
      order(section(markup, "Review").text, ["Review plan", "Changes requested", "Revise plan", "Updated", "Review revision", "Passed"]);
      order(section(markup, "Verify").text, ["Check implementation", "Fix needed", "Fix findings", "Updated",
        "BB permission blocked", "Verify fix", "Passed", "Worker deleted"]);
      assert.match(section(markup, "Apply").text, /Implement change.*Completed/s);
      assert.match(markup, /Elapsed time since the BB turn started"[^>]*>1s/);
      assert.match(section(markup, "Verify").text, /Fix needed.*>2m 04s<.*Updated.*>1m 10s</s);
      for (const run of history) for (const id of [run.runId, run.callId, run.attempt, run.workerId!]) assert.ok(!markup.includes(id), id);
      noIdentifiers(markup);
    }
    // Each row opens its own verified worker. A deleted worker leaves its row inspectable without a dead link.
    const markup = panel();
    assert.doesNotMatch(section(markup, "Verify").text, /data-loop-planned/);
    click("Open worker for Review plan");
    click("Open worker for Review revision");
    assert.deepEqual(navigated.splice(0), ["thr_fixture_0", "thr_fixture_2"]);
    click("Open worker for Revise plan");
    assert.deepEqual(navigated.splice(0), ["thr_fixture_1"]);
    click("Open worker for Fix findings");
    assert.deepEqual(navigated.splice(0), ["thr_fixture_5"]);
    assert.ok(buttons.filter(b => b.label === "Open worker for Check implementation").length === 1, "the deleted worker has no link");
    assert.match(markup, /Passed/);
    const fixing = { ...history[5], blocker: null, active: true, state: "running" as const, outcome: null,
      modelLabel: "Opus 5.5", startedAt: Date.now() - 46_000, finishedAt: null };
    value = delivery(fixing, [...history.slice(0, 5), fixing], strip("Verify", { Verify: { planned: ["Verify"] } }));
    const repair = section(panel(), "Verify").text;
    assert.match(repair, /Fix findings.*data-loop-planned="true"[^>]*>.*?<span[^>]*>Verify fix<\/span>/s);
    assert.match(repair, /Fix findings.*<small data-loop-outcome="true"[^>]*><\/small><time[^>]*>\d+s<\/time>/s);
    assert.doesNotMatch(repair, /Open worker for Verify fix|Opus 5\.5/);
  });

  await t.test("settled corrections waiting for the parent collapse by default with the fresh check available", async t => {
    const mounted = mountPanel(t);
    for (const [phase, heading, title, check] of [
      ["Revise", "Review", "Revise: feature", "Review revision"],
      ["Apply", "Verify", "Repair: feature", "Verify fix"],
    ] as const) {
      const correction: LoopRunView = { ...completed, runId: laterId, phase, heading, title };
      const show = (run: LoopRunView, status: Summary["status"] = "active") => {
        value = delivery(run, [run], strip(heading, { [heading]: { status, planned: [heading] } }));
      };
      show(correction);
      for (const markup of [preview(), panel()]) {
        const details = section(markup, heading);
        assert.equal(details.open, false, title);
        assert.match(details.text.split("</summary>")[0], /Waiting for parent/);
        assert.match(markup, new RegExp(`sr-only">${heading} · In progress`));
      }
      await mounted.show();
      const disclosure = mounted.container.querySelector<HTMLDetailsElement>(`details[data-loop-phase="${heading}"]`)!;
      assert.equal(disclosure.open, false);
      await act(() => {
        disclosure.open = true;
        const event = mounted.container.ownerDocument.createEvent("Event");
        event.initEvent("toggle", false, false);
        disclosure.dispatchEvent(event);
      });
      await mounted.show();
      assert.equal(disclosure.open, true);
      const planned = disclosure.querySelectorAll("[data-loop-planned]");
      assert.equal(planned.length, 1);
      assert.match(planned[0].textContent ?? "", new RegExp(`${check}.*Planned`));

      show({ ...correction, state: "running", active: true, finishedAt: null });
      assertOpen("Running");
      show({ ...correction, state: "reserved", workerId: null, launch: "blocked", outcome: null,
        startedAt: null, finishedAt: null }, "blocked");
      assertOpen("Blocked");
      function assertOpen(label: string) {
        for (const markup of [preview(), panel()]) {
          const details = section(markup, heading);
          assert.equal(details.open, true);
          assert.match(details.text.split("</summary>")[0], new RegExp(label));
          assert.doesNotMatch(details.text, /Waiting for parent/);
        }
      }
    }
  });

  await t.test("a return to Review marks where it came from and which results need a fresh check", () => {
    const mark = (index: number, phase: LoopRunView["phase"], heading: Heading, extra: Partial<LoopRunView>): LoopRunView => ({
      ...completed, phase, heading, title: phase + ": feature", runId: earlyId.slice(0, -1) + index,
      workerId: "thr_fixture_" + index, ...extra,
    });
    const review = mark(0, "Review", "Review", {});
    const apply = mark(1, "Apply", "Apply", { recheck: true });
    const verify = mark(2, "Verify", "Verify", { outcome: "escalate" });
    const revise = mark(3, "Revise", "Review", { from: "Verify" });
    const fresh = mark(4, "Review", "Review", { afterCorrection: true, state: "running", active: true, canStop: true, outcome: null, finishedAt: null });
    value = delivery(fresh, [review, apply, verify, revise, fresh], strip("Review", {
      Apply: { status: "recheck", outcome: "next" }, Verify: { status: "recheck", outcome: "escalate" },
      Archive: { planned: ["Archive"] }, Review: { planned: [] },
    }));
    const markup = panel();
    assert.match(section(markup, "Review").text, /Revise plan.*Returned from Verify.*Review revision/s);
    assert.match(markup, /Apply · Needs a fresh check.*Verify · Needs a fresh check/s);
    // The original typed outcome stays visible on the historical row, but it is not current proof.
    assert.match(section(markup, "Apply").text, /Needs a fresh check.*Implement change.*Completed.*Needs a fresh check/s);
    assert.doesNotMatch(section(markup, "Apply").text + section(markup, "Verify").text, /agent done/);
    assert.equal(section(markup, "Apply").open, false);
    assert.doesNotMatch(markup, /Repair/);
  });

  await t.test("a workerless attempt says why it has no agent, with no link or Stop", async t => {
    const reviewer: LoopRunView = { ...completed, outcome: "iterate", title: "Review: feature" };
    const workerless = (extra: Partial<LoopRunView>): LoopRunView => ({
      ...running, phase: "Revise", heading: "Review", title: "Revise: feature", workerId: null, active: true, canStop: false,
      state: "reserved", startedAt: null, outcome: null, continuation: "suspended", ...extra,
    });
    for (const [extra, label, action] of [
      [{ launch: "waiting" as const }, /Reserved · waiting for a worker/, null],
      [{ launch: "blocked" as const, diagnostic: "A launch check blocked dispatch. The owning parent can inspect Loop status." },
        /Couldn’t start agent/, /Parent needs to review the launch/],
      [{ launch: "rejected" as const, state: "rejected" as const, active: false }, /Launch rejected/, /rejected the launch before creating a worker/],
      [{ launch: "uncertain" as const, state: "held" as const, active: false }, /Worker attachment unverified/, /could not verify that a worker attached/],
    ] as const) {
      const attempt = workerless(extra);
      const blocked = extra.launch !== "waiting";
      value = delivery(attempt, [reviewer, attempt], strip("Review", {
        Review: { status: blocked ? "blocked" : "active", planned: ["Review"] },
      }));
      const markup = panel();
      const text = section(markup, "Review");
      assert.match(text.text, new RegExp(`Review plan.*Changes requested.*Revise plan.*${label.source}`, "s"));
      if (action) assert.match(text.text, action);
      assert.doesNotMatch(text.text, /Open worker for Revise|Stop worker/);
      assert.match(text.text, /data-loop-planned="true"[^>]*>.*?<span[^>]*>Review revision<\/span>.*Planned/s);
      assert.doesNotMatch(text.text, /Open worker for Review revision/);
      assert.equal(text.open, true);
      assert.doesNotMatch(markup, /Worker attachment unverified.*Stop worker/s);
      if (extra.launch === "blocked") {
        assert.doesNotMatch(text.text, /Parent inspection required/);
        const mounted = mountPanel(t);
        await mounted.show();
        const trigger = mounted.container.querySelector<HTMLButtonElement>(".agent.blocked")!;
        const guidance = mounted.container.ownerDocument.getElementById(trigger.getAttribute("aria-controls")!)!;
        assert.equal(trigger.getAttribute("aria-describedby"), guidance.id);
        assert.equal(trigger.getAttribute("aria-expanded"), "false");
        assert.equal(guidance.hasAttribute("data-open"), false);
        await act(() => trigger.click());
        assert.equal(trigger.getAttribute("aria-expanded"), "true");
        assert.equal(guidance.hasAttribute("data-open"), true);
        assert.match(guidance.textContent ?? "", action!);
        await act(() => trigger.click());
        assert.equal(guidance.hasAttribute("data-open"), false);
      }
    }
    // An ordinary reservation is not a failure, and the reviewer keeps its own outcome.
    const waiting = workerless({ launch: "waiting", continuation: "explicit" });
    value = delivery(waiting, [reviewer, waiting]);
    assert.doesNotMatch(panel(), /blocked|rejected|unverified|Parent needs/i);
  });

  await t.test("mounted history pagination preserves disclosures and an in-flight Stop", async t => {
    const earlier: LoopRunView = { ...completed, runId: earlyId.slice(0, -1) + "2", title: "Revise: feature", phase: "Revise", workerId: "thr_fixture_2" };
    const earlierCheck: LoopRunView = { ...completed, runId: earlyId.slice(0, -1) + "3", title: "Verify: feature",
      phase: "Verify", heading: "Verify", workerId: "thr_fixture_3" };
    value = { ...delivery(running, [completed], strip("Apply", { Verify: { status: "recheck" } })), nextCursor: earlyId };
    const mounted = mountPanel(t);
    const before = panel();
    assert.match(section(before, "Apply").text, /Running.*Implement change/s);
    assert.match(before, /Show more attempts/);
    assert.equal((section(before, "Review").text.match(/<li data-loop-attempt="true">/g) ?? []).length, 1);
    const count = mutations.length;
    let finish!: () => void;
    const normal = stopReply;
    stopReply = () => new Promise(resolve => { finish = () => resolve({ cancellationRecorded: true }); });
    t.after(() => { stopReply = normal; loadingPage = false; nextPage = undefined; });
    await mounted.show();
    const verifyHeading = mounted.container.querySelector<HTMLDetailsElement>('details[data-loop-phase="Verify"]')!;
    assert.equal(verifyHeading.open, false);
    assert.equal(verifyHeading.querySelectorAll("[data-loop-attempt]").length, 0);
    await act(() => {
      verifyHeading.open = true;
      const event = mounted.container.ownerDocument.createEvent("Event");
      event.initEvent("toggle", false, false);
      verifyHeading.dispatchEvent(event);
    });
    await act(() => mounted.button("Stop worker")!.click());
    loadingPage = true;
    await act(() => mounted.button("Show more attempts")!.click());
    assert.match(mounted.container.textContent!, /Loading more attempts/);
    function stillMounted() {
      assert.equal(mounted.container.querySelector('details[data-loop-phase="Verify"]'), verifyHeading);
      assert.equal(verifyHeading.open, true);
      assert.match(section(mounted.container.innerHTML, "Apply").text, /Requesting Stop/);
      assert.equal(mounted.button("Stop worker"), undefined);
      assert.equal(mutations.length, count + 1);
    }
    stillMounted();
    loadingPage = false;
    nextPage = { ...delivery(running, [completed, earlier, earlierCheck]), phases: value.phases };
    await mounted.show();
    stillMounted();
    assert.ok(reads.some(read => read.input.cursor === earlyId && read.input.handoffId === handoffId));
    const after = mounted.container.innerHTML;
    const review = section(after, "Review").text;
    assert.equal((review.match(/<li data-loop-attempt="true">/g) ?? []).length, 2, "each attempt appears once");
    assert.match(review, /Review plan.*Revise plan/s);
    assert.match(verifyHeading.textContent ?? "", /Check implementation/);
    assert.equal(verifyHeading.querySelectorAll("[data-loop-attempt]").length, 1);
    assert.doesNotMatch(after, /Show more attempts/);
    await act(async () => finish());
    assert.match(section(mounted.container.innerHTML, "Apply").text, /Cancellation recorded/);
  });

  await t.test("incomplete history keeps the current attempt visible", () => {
    value = { ...delivery(running, [completed]), incomplete: true, history: [] };
    const broken = panel();
    assert.match(broken, /Incomplete history/);
    assert.match(section(broken, "Apply").text, /Implement change/);
    assert.doesNotMatch(broken, /Stop worker.*Stop worker/s);
  });

  function mountPanel(t: TestContext, inChat = false) {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = createWindow().document.body;
    const root = createRoot(container);
    const Panel = tabs[0].component as ComponentType<ExperimentalThreadActionTabProps>;
    t.after(async () => {
      await act(() => root.unmount());
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    });
    const show = () => act(() => root.render(inChat
      ? createElement(directives[0].component, {
          attributes: { handoff: handoffId },
          source: `::openspec-loop-preview{handoff="${handoffId}"}`,
          message: { id: "fixture-message", threadId: owner, turnId: null, projectId: null },
          openWorkspaceFile: null,
        })
      : createElement(Panel, { threadId: owner, environment: null, params: { handoffId } })));
    const button = (label: string) => Array.from(container.querySelectorAll("button")).find(b => b.textContent === label);
    return { container, show, button };
  }

  for (const cached of [false, true]) await t.test(
    `a mounted successor keeps a deferred Stop refusal on the original attempt with ${cached ? "cached" : "unloaded"} history`, async t => {
    const mounted = mountPanel(t);
    const normal = stopReply;
    t.after(() => { stopReply = normal; });
    const count = mutations.length;
    let refuse!: () => void;
    stopReply = () => new Promise(resolve => { refuse = () => resolve({ cancellationRecorded: false }); });
    value = { ...delivery(running, [completed]), nextCursor: laterId };
    t.after(() => { nextPage = undefined; });
    await mounted.show();
    if (cached) {
      nextPage = delivery(running, [running]);
      await act(() => mounted.button("Show more attempts")!.click());
      assert.match(section(mounted.container.innerHTML, "Apply").text, /Running.*Implement change.*Elapsed time/s);
    }
    await act(() => mounted.button("Stop worker")!.click());
    const original = { ...running, state: "completed", active: false, canStop: false, outcome: "next", clearanceRefused: true } as const;
    const successor: LoopRunView = { ...running, runId: earlyId.slice(0, -1) + "3", phase: "Verify", heading: "Verify",
      title: "Verify: feature", workerId: "thr_fixture_successor" };
    // The first page follows the successor before the old attempt's page refreshes.
    value = { ...delivery(successor, [completed]), nextCursor: laterId };
    await mounted.show();
    const retained = () => section(mounted.container.innerHTML, "Apply").text;
    assert.match(retained(), /Implement change.*Attempt status unavailable.*Requesting Stop/s);
    assert.doesNotMatch(retained(), /Running|Completed|Elapsed time/);
    await act(async () => refuse());
    assert.match(retained(), /Implement change.*Attempt status unavailable.*no longer eligible/s);
    assert.doesNotMatch(retained(), /Running|Completed|Elapsed time/);
    nextPage = delivery(successor, [original, successor]);
    if (cached) await mounted.show();
    else await act(() => mounted.button("Show more attempts")!.click());
    assert.match(section(mounted.container.innerHTML, "Apply").text, /Implement change.*Completed.*no longer eligible/s);
    assert.match(section(mounted.container.innerHTML, "Apply").text, /Clearance refused/);
    assert.doesNotMatch(retained(), /Attempt status unavailable/);
    assert.equal((retained().match(/Open worker for Implement change/g) ?? []).length, 1);
    const verify = section(mounted.container.innerHTML, "Verify").text;
    assert.doesNotMatch(verify, /no longer eligible|Clearance refused/);
    assert.match(verify, /Stop worker/);
    assert.equal(Array.from(mounted.container.querySelectorAll("button")).filter(b => b.textContent === "Stop worker").length, 1);
    assert.deepEqual(mutations.slice(count), [{
      method: "loopStopRun", input: { ownerThreadId: owner, handoffId, runId: laterId, workerId: worker, target: "running" },
    }]);
  });

  await t.test("attempt rows keep accepted outcomes alongside BB failures and other terminal states", () => {
    for (const [phase, state, outcome, status, result] of [
      ["Review", "failed", "next", "Failed", "Passed"],
      ["Apply", "failed", "next", "Failed", "Completed"],
      ["Verify", "failed", "iterate", "Failed", "Fix needed"],
      ["Review", "interrupted", "escalate", "Interrupted", "Needs owner attention"],
      ["Apply", "cancelled", "next", "Cancelled", "Completed"],
      ["Review", "completed", "next", "Passed", "Passed"],
      ["Verify", "completed", "iterate", "Fix needed", "Fix needed"],
      ["Apply", "completed", "escalate", "Needs owner attention", "Needs owner attention"],
    ] as const) {
      const run = { ...completed, state, phase, heading: phase, outcome, title: phase + ": feature" };
      value = delivery(run, [run], strip(phase, { [phase]: { status: state === "failed" ? "blocked" : "active" } }));
      const { text, open } = section(panel(), phase);
      const row = text.slice(text.indexOf("<ul"));
      assert.match(row, new RegExp(status));
      assert.equal((row.match(new RegExp(result, "g")) ?? []).length, 1, `${phase} ${state} ${outcome}`);
      if (state !== "completed") assert.doesNotMatch(row, /agent done/);
      if (state === "failed") {
        assert.equal(open, true);
        assert.match(text, /Blocked/);
        assert.match(row, /agent blocked.*Failed/s);
      }
    }
  });

  await t.test("elapsed time starts with a turn and worker links require an available attachment", () => {
    for (const [state, label, launch] of [
      ["held", "Worker attachment unverified", "uncertain"], ["deleted", "Worker deleted", null], ["rejected", "Launch rejected", "rejected"],
    ] as const) {
      value = delivery({
        ...completed, state, workerId: state === "deleted" ? worker : null, workerDeleted: state === "deleted", launch,
        startedAt: state === "deleted" ? completed.startedAt : null, finishedAt: null, outcome: null,
        diagnostic: null,
      });
      assert.match(preview(), new RegExp(label));
      assert.doesNotMatch(panel(), /Stop worker|Open worker for|Elapsed time since/);
    }
    for (const [state, label] of [["queued", "Queued"], ["attached", "Starting"]] as const) {
      value = delivery({ ...running, title: "Repair: feature", heading: "Verify", state, startedAt: null, canStop: state === "queued" });
      const details = panel();
      assert.match(details, new RegExp(`Fix findings.*${label}`, "s"));
      assert.doesNotMatch(details, /Elapsed time since/);
      if (state === "queued") assert.match(details, /Stop worker/);
      else assert.doesNotMatch(details, /Stop worker/);
    }
    value = delivery({ ...completed, state: "interrupted", outcome: "escalate", blocker: "permission" },
      undefined, strip("Review", { Review: { status: "blocked" } }));
    assert.match(panel(), /Interrupted.*BB permission blocked/s);
    assert.doesNotMatch(panel(), /agent done/);
    value = delivery({ ...completed, state: "failed", outcome: null, diagnostic: "BB recorded a failure." });
    assert.match(panel(), /Failed.*BB recorded a failure/s);
  });

  await t.test("delivery reads expose only typed state through interruption, receipt and resume", () => {
    const { run, attempt, call, phase, handoff, decision, options, recommended, rationale } = payload;
    const opening: DecisionOpening = { opening: "private-opening", openedAt: 1 };
    const saved = {
      id: handoff, owner, boundRunId: run, args: { attempt }, predecessor: null, request: { change: payload.change },
      executions: [{ id: run, attempt, call, phase, trigger: "start", continuePhases: false,
        holdNotice: { state: "sent", at: 1, error: "private diagnostic" }, title: running.title, predecessor: null,
        selection: { provider: "private-provider", model: "private-model", reasoningLevel: "" }, reservedAt: 1 }],
      decisions: [{ ...payload, id: decision, required: "human", presentations: [{ options, recommended, rationale, openings: [opening] }] }],
    } as unknown as Handoff;
    const current = saved.decisions![0];
    const read = () => {
      const result = deliveryView(saved)!;
      const contract = loopUiRpcContract.loopDeliveryView.output;
      assert.deepEqual(contract.parse({ delivery: result }).delivery, result);
      assert.doesNotMatch(JSON.stringify(result), /private|temperature|stations|exports|Celsius|rounding|opening|options|receipt|trigger|notice/);
      return result;
    };
    assert.equal(read().current.launch, "waiting");
    assert.deepEqual(read().current.decisionStates, ["presented"]);
    assert.equal(read().decisionId, decision);
    saved.ownerStopped = true;
    assert.equal(read().decision, "blocked");
    assert.equal(read().decisionId, undefined);
    saved.ownerStopped = false;
    current.call = "unrelated";
    assert.equal(read().decisionId, undefined);
    current.call = call;
    opening.outcome = "cancelled";
    assert.equal(read().decision, "interrupted");
    assert.equal(read().decisionId, undefined);
    current.presentations![0].openings.push({ opening: "private-new", openedAt: 2, outcome: "received",
      response: { source: "composer", receipt: "private-receipt", receivedAt: 3, text: "private-answer" } });
    assert.equal(read().decision, "received");
    assert.equal(read().hold, "decision");
    assert.equal(read().decisionId, undefined);
    current.answer = "private-answer";
    current.interpretation = "private-interpretation";
    assert.equal(read().decision, "answered");
    current.reserved = { run: earlyId, attempt: "second", call: "second-call", at: 4 };
    assert.equal(read().decision, "reserved");
    current.delivered = current.reserved;
    assert.equal(read().decision, "delivered");
    assert.deepEqual(read().history[0].decisionStates, ["delivered"]);
  });

  await t.test("Answer guidance is neutral and never names a form, decision or identifier", () => {
    const current: LoopRunView = { ...running, decisionStates: ["presented"] };
    const waiting = () => {
      value = { ...delivery(current, [completed, current], strip("Apply", { Apply: { status: "blocked" } })),
        hold: "decision", decision: "presented", decisionId: payload.decision };
    };
    waiting();
    const action = />Answer<\/button>/;
    assert.match(preview(), action);
    assert.equal(section(preview(), "Apply").open, true);
    activate = "Answer";
    const guidance = panel();
    assert.match(section(guidance, "Apply").text, /Waiting for your decision.*Answer in the parent composer.*If no decision form is there/s);
    assert.ok(!guidance.includes(payload.decision));
    assert.doesNotMatch(guidance, /textarea|temperature|Celsius|Submit answer|form is open|Decision details/);
    assert.equal(mutations.length, 0);
    error = true;
    assert.doesNotMatch(preview(), action);
    error = false;
    value.incomplete = true;
    assert.doesNotMatch(panel(), action);
    waiting();
    for (const [decision, label] of [
      ["interrupted", "Interrupted"], ["received", "Response received"], ["answered", "Decision answered"],
      ["reserved", "Resuming"], ["delivered", "Answer delivered"], ["blocked", "Blocked"],
    ] as const) {
      value = { ...delivery(running), hold: ["interrupted", "received", "blocked"].includes(decision) ? "decision" : "delivery", decision };
      const markup = preview();
      assert.match(markup, new RegExp(label));
      assert.doesNotMatch(markup, /Waiting for your decision|>Answer<|temperature/);
    }
    // Response received describes the parent's work, not another form.
    value = { ...delivery(running), hold: "decision", decision: "received" };
    assert.match(panel(), /Response received · The parent needs to review it/);
    assert.doesNotMatch(panel(), /textarea|Submit answer/);
  });

  await t.test("confirmation, owner decisions and release are separate saved facts", () => {
    const archive = { ...completed, title: "Archive: feature", phase: "Archive" as const, heading: "Archive" as const, outcome: null };
    value = delivery(archive);
    assert.match(panel(), /Pending confirmation/);
    value = delivery(completed);
    assert.doesNotMatch(panel(), /Pending confirmation/);
    value = delivery(running);
    value.decision = "waiting";
    value.hold = "decision";
    assert.match(preview(), /Decision pending/);
    value.decision = "answered";
    value.hold = "delivery";
    assert.match(panel(), /Decision answered/);
    value = delivery({ ...completed, decisionStates: ["answered", "reserved", "delivered"] });
    assert.match(panel(), /Answered, awaiting resume.*Reserved, awaiting clearance.*Answer delivered/s);
    assert.doesNotMatch(panel(), /Waiting for your decision/);
    value = { ...delivery(completed), hold: "inspection", disposition: "inspection" };
    assert.match(panel(), /Inspection required/);
    value = { ...delivery(completed, undefined, strip("Review", { Review: { status: "stopped" } })),
      hold: null, disposition: "owner-closed", checkoutReleased: true };
    assert.match(preview(), /Closed by owner.*Checkout released/s);
    assert.match(preview(), /data-loop-phase-status[^>]*>Stopped/);
    assert.doesNotMatch(preview(), /Archive confirmed/);
    // Routine checkout details stay out of an ordinary delivery.
    value = delivery(running);
    assert.doesNotMatch(panel(), /Checkout held|Checkout released/);
    for (const checkoutReleased of [false, true]) {
      value = {
        ...delivery({ ...archive, closeout: { archiveConfirmed: true, checkoutReleased } }, undefined,
          strip("Archive", { Archive: { status: "done", outcome: null } })),
        disposition: "confirmed-archive", checkoutReleased, hold: checkoutReleased ? null : "archive-settling",
      };
      const markup = panel();
      const archiveSection = section(markup, "Archive");
      assert.equal(archiveSection.open, !checkoutReleased);
      assert.match(markup, checkoutReleased ? /data-loop-state[^>]*>Complete/ : /data-loop-state[^>]*>Settling/);
      assert.doesNotMatch(markup, /Pending confirmation/);
      if (checkoutReleased) {
        assert.match(archiveSection.text, /Archive change.*>Completed<.*Archive confirmed · Checkout released/s);
        assert.doesNotMatch(markup.split("</details>")[1], /Archive confirmed|Checkout released/);
      } else {
        assert.match(markup, /Archive confirmed.*Checkout held · settling the archive/s);
      }
    }
  });

  await t.test("only eligible current panel actions capture a Stop target, even across a successor", () => {
    value = delivery(running, [completed, running]);
    assert.doesNotMatch(preview(), /Stop worker/);
    assert.equal((panel().match(/Stop worker/g) ?? []).length, 1, "only the current row can stop");
    value = delivery({ ...running, canStop: false }, [completed, { ...running, canStop: false }]);
    assert.doesNotMatch(panel(), /Stop worker/);
    for (const target of ["queued", "running"] as const) {
      value = delivery({ ...running, state: target, startedAt: target === "queued" ? null : running.startedAt });
      panel();
      value = delivery({ ...running, runId: earlyId, workerId: "thr_fixture_new" });
      click("Stop worker");
      assert.deepEqual(mutations.at(-1), {
        method: "loopStopRun", input: { ownerThreadId: owner, handoffId, runId: laterId, workerId: worker, target },
      });
    }
    assert.equal(mutations.length, 2);
    value = delivery(running);
    error = true;
    assert.match(panel(), /stale/);
    assert.doesNotMatch(panel(), /Stop worker/);
    assert.match(banner(), /Could not refresh/);
    error = false;
  });

  await t.test("mounted Stop needs a fresh click after refusal and protects pending or uncertain requests", async t => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    t.after(() => Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT"));
    const Panel = tabs[0].component as ComponentType<ExperimentalThreadActionTabProps>;
    for (const reply of ["refused", "uncertain", "recorded"]) await t.test(reply, async t => {
      const container = createWindow().document.body;
      const root = createRoot(container);
      const normal = stopReply;
      t.after(async () => {
        stopReply = normal;
        await act(() => root.unmount());
      });
      const show = (run: LoopRunView) => act(() => {
        value = delivery(run);
        root.render(createElement(Panel, { threadId: owner, environment: null, params: { handoffId } }));
      });
      const button = () => Array.from(container.querySelectorAll("button")).find(b => b.textContent === "Stop worker");
      const before = mutations.length;
      let finish!: () => void;
      stopReply = async () => {
        await new Promise<void>(resolve => { finish = resolve; });
        if (reply === "uncertain") throw new Error("Lost response");
        return { cancellationRecorded: reply === "recorded" };
      };
      await show({ ...running, state: "queued", startedAt: null });
      await act(() => button()!.click());
      if (reply !== "refused") await show(running);
      assert.equal(button(), undefined);
      await act(async () => finish());
      assert.equal(button(), undefined);
      if (reply === "refused") {
        await show({ ...running, canStop: false });
        assert.equal(button(), undefined);
      }
      await show(running);
      const request = (target: string) => ({
        method: "loopStopRun", input: { ownerThreadId: owner, handoffId, runId: laterId, workerId: worker, target },
      });
      assert.deepEqual(mutations.slice(before), [request("queued")]);
      if (reply !== "refused") {
        assert.equal(button(), undefined);
        return;
      }
      assert.ok(button(), "eligible running turn should offer Stop");
      stopReply = normal;
      await act(async () => button()!.click());
      assert.deepEqual(mutations.slice(before), [request("queued"), request("running")]);
      assert.equal(button(), undefined);
    });
  });

  await t.test("a panel failure shows the same progress in the composer card and preview", async t => {
    panelAvailable = false;
    value = delivery(running, [completed, running]);
    rows = [{ kind: "handoff", id: handoffId, change: "feature", reason: "delivery" }];
    activate = "Open delivery feature";
    const fallback = banner();
    assert.match(fallback, /Side panel unavailable.*Implement change/s);
    assert.doesNotMatch(fallback, /Draft inspection|Stop worker/);
    noIdentifiers(fallback);
    const mounted = mountPanel(t, true);
    await mounted.show();
    const opener = mounted.container.querySelector<HTMLButtonElement>("header button[data-loop-open-panel]")!;
    assert.equal(opener.textContent, "feature");
    await act(() => opener.click());
    assert.match(mounted.container.innerHTML, /Side panel unavailable/);
    assert.deepEqual(opens.at(-1), opens[0]);
  });
});
