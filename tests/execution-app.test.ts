import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { test } from "node:test";
import { createWindow } from "domino";
import { act, createElement, Fragment, isValidElement, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { QueryClient } from "@tanstack/react-query";
import { createRpcQueryHooks } from "@get-bb/plugin-sdk/internal/rpc-query-host";
import type { ComposerDraftSnapshot, ExperimentalThreadActionTabProps, PluginAppBuilder, PluginPendingInteractionProps } from "@get-bb/plugin-sdk/app";
import { closeoutRows, type CloseoutRow } from "../src/closeout.ts";
import { deliveryView } from "../src/execution-ui.ts";
import type { DecisionOpening, Record as Handoff } from "../src/handoffs.ts";
import { loopRunTabId, loopUiRpcContract, type LoopDeliveryView, type LoopRunView } from "../src/ui-contract.ts";

const owner = "thr_fixture_parent";
const worker = "thr_fixture_worker";
const earlyId = "loop_12345678-4321-4321-8321-123456789abc";
const laterId = "loop_12345678-4321-4321-8321-123456789abd";
const handoffId = earlyId.slice(5);
const completed: LoopRunView = {
  trigger: "start", continuePhases: false, continuation: "explicit", notice: null, holdNotice: null,
  handoffId, callId: "review-call", attempt: "review-attempt", clearanceRefused: false,
  runId: earlyId, change: "feature", phase: "Review", title: "Review: feature", state: "completed", active: false, canStop: false,
  workerId: worker, reservedAt: 1, startedAt: 2, finishedAt: 1002, outcome: "next", blocker: null, closeout: null,
  selection: { provider: "codex", model: "fixture-model", reasoningLevel: "medium" },
  diagnostic: null, cancellation: null, workerDeleted: false,
};
const running: LoopRunView = {
  ...completed, trigger: "advance", runId: laterId, callId: "apply-call", attempt: "apply-attempt", phase: "Apply", title: "Apply: feature", active: true, canStop: true, state: "running",
  startedAt: Date.now(), finishedAt: null, outcome: null,
};

function delivery(current: LoopRunView, history = [current]): LoopDeliveryView {
  return {
    current, selected: current, history,
    nextCursor: null, incomplete: false, hold: "delivery", decision: null,
    disposition: "pending", checkoutReleased: false, completed: [], remaining: [],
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
  const storage = new Map<string, string>();
  t.beforeEach(() => { storage.clear(); activate = undefined; });
  let rows: CloseoutRow[] = [];
  let value = delivery(running, [completed, running]);
  let nextPage: LoopDeliveryView | undefined;
  let error = false;
  let storageAvailable = true;
  let panelAvailable = true;
  const sessionStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, item: string) => storage.set(key, item),
    removeItem: (key: string) => storage.delete(key),
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { setInterval, clearInterval, get sessionStorage() {
      if (!storageAvailable) throw new Error("storage unavailable");
      return sessionStorage;
    } },
  });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  const mutations: unknown[] = [];
  let stopReply = async () => ({ cancellationRecorded: true });
  const copies: string[] = [];
  const emptyDraft = { text: "", mentions: [], attachments: [] };
  let draft: ComposerDraftSnapshot = emptyDraft;
  let threadId = owner;
  let compact = false;
  const runtime = {
    experimental_useQuestionFormHost: () => ({ density: compact ? "compact" : "default", promptShownAbove: compact ? question : null }),
    experimental_useRpcMutation: ({ method }: { method: string }) => ({
      mutate: async (input: unknown) => { mutations.push({ method, input }); return stopReply(); },
    }),
    experimental_copyToClipboard: async ({ text }: { text: string }) => { copies.push(text); return true; },
    useBbNavigate: () => ({ toThread: (id: string) => navigated.push(id) }),
    experimental_useAppPanel: () => ({ openTab: (options: unknown) => { opens.push(options); return panelAvailable; } }),
    useComposer: () => ({
      scope: { kind: "thread", threadId },
      get draft() { return draft; },
      replace(update: (value: ComposerDraftSnapshot) => ComposerDraftSnapshot) { draft = update(draft); },
      submit() { assert.fail("Inspection must never submit a message"); },
    }),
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
      if (input.cursor !== undefined) return { data: { delivery: nextPage ?? null }, error };
      const selected = input.runId === undefined ? value.current : value.history.find(run => run.runId === input.runId);
      return { refetch: async () => {}, data: { delivery: input.ownerThreadId === owner && input.handoffId === handoffId && selected
        ? { ...value, selected } : null }, error };
    },
  };
  Object.defineProperty(globalThis, "__bbPluginRuntime", {
    configurable: true, value: { react: { createElement }, pluginSdkApp: runtime },
  });
  t.after(() => Reflect.deleteProperty(globalThis, "__bbPluginRuntime"));

  function render(component: unknown, props?: Record<string, unknown>) {
    buttons.length = 0;
    return renderToStaticMarkup(createElement(component as ComponentType, props));
  }
  const banner = () => render(banners[0].component);
  const preview = (handoff = handoffId, threadId = owner) =>
    render(directives[0].component, { attributes: { handoff }, message: { threadId } });
  const panel = (id = handoffId) => render(tabs[0].component, { threadId: owner, params: { handoffId: id } });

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
    for (const text of [payload.change, handoffId, laterId, payload.decision, payload.evidence, payload.consequence,
      ...payload.options.flatMap(o => [o.label, o.consequence]), payload.rationale]) assert.ok(markup.includes(text));
    assert.match(markup, /Which &lt;temperature&gt;.*Celsius.*Recommended.*Local units.*Custom answer/s);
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
    assert.equal(storage.size, 0);
    assert.equal(mutations.length, 0);
  });

  await t.test("promotion and lost reply recovery use a single navigation-only list", () => {
    assert.equal(banner(), "");
    rows = [{ kind: "preparation", id: "fixture-preparation", change: "feature", reason: "preparation" }];
    assert.match(banner(), /Held for plan preparation.*status fixture-preparation --json/s);
    assert.deepEqual(buttons, []);
    rows = closeoutRows([{
      id: handoffId, request: { change: "feature" }, decision: { question: "Private" }, ownerStopped: true,
    } as Handoff], []);
    const promoted = banner();
    assert.match(promoted, new RegExp(`feature.*Decision pending.*status ${handoffId} --json`, "s"));
    assert.doesNotMatch(promoted, /Stopped by you|Private|preparation|Stop worker/);
    click(`Open delivery feature ${handoffId}`);
    assert.deepEqual(opens, [{
      tab: { id: loopRunTabId, context: { kind: "thread" }, availability: "action" },
      title: "Loop · feature", params: { handoffId },
    }]);
    // The composer route used no chat message or delivery read.
    assert.ok(reads.every(read => read.method === "closeout"));
    assert.match(panel(), /Apply: feature.*Running/s);
    preview();
    click("Open in right panel");
    assert.deepEqual(opens[1], opens[0]);
    rows = [];
    assert.equal(banner(), "");
  });

  await t.test("explicit selection survives remount and leaves the tab identity unchanged", () => {
    preview();
    click("Select attempt");
    assert.deepEqual([...storage.values()], [earlyId]);
    assert.match(panel(), new RegExp(`Apply: feature.*Selected attempt.*Review: feature.*${earlyId}`, "s"));
    assert.deepEqual(reads.at(-1)?.input, { ownerThreadId: owner, handoffId, runId: earlyId });
    assert.match(preview(), /Selected attempt/);
    click("Open in right panel");
    assert.deepEqual(opens.at(-1), opens[0]);
    assert.match(preview(handoffId, "thr_fixture_other"), /unavailable in this thread/);
    assert.equal(reads.at(-1)?.input.runId, undefined);
    const count = reads.length;
    assert.match(preview("wfr_other"), /valid handoff attribute/);
    assert.match(panel("wfr_other"), /Open a Loop delivery/);
    assert.equal(reads.length, count);
    const successor = { ...running, runId: earlyId.slice(0, -1) + "f", phase: "Verify" as const, title: "Verify: feature" };
    value = delivery(successor, [completed, running, successor]);
    assert.match(panel(), /Verify: feature.*Selected attempt.*Review: feature/s);
    assert.doesNotMatch(panel(), /Stop worker/);
    value = delivery(running);
    assert.match(panel(), /unavailable in this thread/);
    assert.doesNotMatch(panel(), /Apply: feature|Stop worker/);
    click("Follow current work");
    assert.equal(storage.size, 0);
    assert.match(panel(), /Apply: feature/);
  });

  await t.test("the BB query cache separates delayed replies by exact selection", async () => {
    const queryClient = new QueryClient();
    let respond!: (value: unknown) => void;
    const held = new Promise(resolve => { respond = resolve; });
    const keys: unknown[] = [];
    const sdk = createRpcQueryHooks(() => ({
      pluginId: "openspec-loop", queryClient, subscribe: () => () => {},
      call: async (_plugin, _method, input) => {
        keys.push(input);
        return keys.length === 1 ? held : { delivery: value };
      },
    }));
    const normal = runtime.experimental_useRpcQuery;
    let read!: () => Promise<void>;
    Object.assign(runtime, { experimental_useRpcQuery(options: Parameters<typeof normal>[0]) {
      const query = sdk.experimental_useRpcQuery(options as Parameters<typeof sdk.experimental_useRpcQuery>[0]);
      read = query.refetch;
      return query;
    } });
    try {
      value = delivery(running, [completed, running]);
      const key = `openspec-loop:selection:${owner}:${handoffId}`;
      storage.set(key, earlyId);
      panel();
      const before = read();
      storage.set(key, laterId);
      panel();
      await read();
      assert.match(panel(), /Selected attempt.*Apply: feature/s);
      respond({ delivery: { ...value, selected: completed } });
      await before;
      assert.deepEqual(keys, [earlyId, laterId].map(runId => ({ ownerThreadId: owner, handoffId, runId })));
      assert.match(panel(), /Selected attempt.*Apply: feature/s);
    } finally {
      respond({ delivery: null });
      queryClient.clear();
      storage.clear();
      runtime.experimental_useRpcQuery = normal;
    }
  });

  await t.test("history distinguishes skipped sends, current authority and an uncertain successor hold", () => {
    const first = { ...completed, continuePhases: true, continuation: "suspended", notice: "delegated" } as const;
    const second = { ...running, trigger: "delegated", continuePhases: true, continuation: "suspended",
      state: "held", workerId: null, holdNotice: "uncertain", active: false, canStop: false } as const;
    value = { ...delivery(second, [first, second]), hold: "submission-unproven" };
    for (const markup of [preview(), panel()]) {
      assert.match(markup, /Delegated transition/);
      assert.match(markup, /Parent inspection required/);
      assert.match(markup, /Launch hold notice.*Delivery uncertain/);
      assert.match(markup, /Routine notice skipped/);
      assert.doesNotMatch(markup, /Stop worker/);
    }
    value = delivery({ ...running, trigger: "resume", continuation: "revoked" });
    assert.match(preview(), /Parent resume.*Delegation revoked/s);
  });

  await t.test("history preserves revisions, repairs, exact calls and late blockers in order", () => {
    const history = (["Review", "Revise", "Review", "Apply", "Verify", "Repair", "Verify"] as const)
      .map((label, index): LoopRunView => ({
        ...completed, phase: label === "Repair" ? "Apply" : label, title: label + ": feature",
        runId: earlyId.slice(0, -1) + index, callId: "call-" + index, attempt: "attempt-" + index,
        workerId: "thr_fixture_" + index, outcome: [0, 4].includes(index) ? "iterate" : "next",
        clearanceRefused: index === 1, blocker: index === 5 ? "permission" : null,
      }));
    value = {
      ...delivery(history.at(-1)!, history),
      completed: history.map(({ phase, title, outcome }) => ({ phase, title, outcome: outcome! })),
      remaining: ["Archive"],
    };
    const markup = preview();
    assert.match(markup, /Review.*Needs another pass.*Repair.*If.*Archive/s);
    assert.match(markup, /Elapsed time since the BB turn started">1s/);
    let list = markup.slice(markup.indexOf("Attempt history"));
    for (const run of history) {
      const index = list.indexOf(run.title);
      assert.ok(index >= 0);
      list = list.slice(index);
      const entry = list.slice(0, list.indexOf("</li>"));
      for (const text of [run.runId, run.callId, run.workerId!]) assert.ok(entry.includes(text));
      if (run.clearanceRefused) assert.match(entry, /Clearance refusal recorded/);
      if (run.blocker) assert.match(entry, /Next phase requested.*BB permission blocked/s);
      list = list.slice(list.indexOf("</li>") + 5);
    }
    click("Open worker thread thr_fixture_1");
    assert.deepEqual(navigated, ["thr_fixture_1"]);
    value.incomplete = true;
    value.history = [];
    assert.match(panel(), /Incomplete history/);
  });

  await t.test("history expands one bounded page at a time", () => {
    value = { ...delivery(running, [completed]), nextCursor: earlyId };
    nextPage = delivery(running);
    preview();
    click("Select attempt");
    activate = "Show more attempts";
    nextPage.selected = completed;
    assert.match(preview(), /Attempt history.*review-call.*apply-call/s);
    assert.deepEqual(reads.at(-1)?.input, { ownerThreadId: owner, handoffId, runId: earlyId, cursor: earlyId });
    click("Follow current work");
    nextPage = undefined;
  });

  await t.test("elapsed time starts with a turn and worker links require an available attachment", () => {
    for (const [state, label] of [
      ["reserved", "Reserved"], ["dispatching", "Dispatching"], ["held", "Held"],
      ["deleted", "Worker deleted"], ["rejected", "Rejected before launch"],
    ] as const) {
      value = delivery({
        ...completed, state, workerId: state === "deleted" ? worker : null, workerDeleted: state === "deleted",
        startedAt: state === "deleted" ? completed.startedAt : null, finishedAt: null, outcome: null,
        diagnostic: state === "held" ? "Attachment is unverified." : null,
      });
      assert.match(preview(), new RegExp(label));
      const details = panel();
      if (state === "held") assert.match(details, /Attachment is unverified/);
      assert.doesNotMatch(details, /Stop worker|Open worker thread|Elapsed time since/);
    }
    for (const [state, label] of [["queued", "Queued"], ["attached", "Attached"]] as const) {
      value = delivery({ ...running, title: "Repair: feature", state, startedAt: null, canStop: state === "queued" });
      const details = panel();
      assert.match(details, new RegExp(`Repair: feature.*${label}`, "s"));
      assert.doesNotMatch(details, /Elapsed time since/);
      if (state === "queued") assert.match(details, /Stop worker/);
      else assert.doesNotMatch(details, /Stop worker/);
    }
    value = delivery({ ...completed, state: "interrupted", outcome: "escalate", blocker: "permission" });
    assert.match(panel(), /Interrupted.*Needs owner attention.*BB permission blocked/s);
    assert.doesNotMatch(panel(), /bg-success/);
    value = delivery({ ...completed, state: "failed", diagnostic: "BB recorded a failure." });
    assert.match(panel(), /Failed.*BB recorded a failure/s);
  });

  await t.test("a deleted worker keeps its completed Review and timing without a dead link", () => {
    const deleted = { ...completed, workerDeleted: true };
    const apply = { ...running, workerId: "thr_fixture_apply" };
    value = delivery(apply, [deleted, apply]);
    preview();
    click("Select attempt");
    const details = panel();
    assert.match(details, /Selected attempt.*Review: feature.*1s.*Complete.*Next phase requested.*Worker deleted/s);
    assert.doesNotMatch(details, new RegExp(`Open worker thread ${worker}`));
    assert.match(details, /Open worker thread thr_fixture_apply/);
    click("Follow current work");
  });

  await t.test("delivery reads expose only typed state and a matching locator through interruption, receipt and resume", () => {
    const { run, attempt, call, phase, handoff, decision, options, recommended, rationale } = payload;
    const opening: DecisionOpening = { opening: "private-opening", openedAt: 1 };
    const saved = {
      id: handoff, owner, boundRunId: run, args: { attempt }, predecessor: null, request: { change: payload.change },
      executions: [{ id: run, attempt, call, phase, trigger: "start", continuePhases: false,
        holdNotice: { state: "sent", at: 1, error: "private diagnostic" }, title: running.title, predecessor: null,
        selection: running.selection, reservedAt: 1 }],
      decisions: [{ ...payload, id: decision, required: "human", presentations: [{ options, recommended, rationale, openings: [opening] }] }],
    } as unknown as Handoff;
    const current = saved.decisions![0];
    const read = () => {
      const result = deliveryView(saved)!;
      const contract = loopUiRpcContract.loopDeliveryView.output;
      assert.deepEqual(contract.parse({ delivery: result }).delivery, result);
      assert.doesNotMatch(JSON.stringify(result), /private|temperature|stations|exports|Celsius|rounding|opening|options|receipt/);
      return result;
    };
    assert.equal(read().current.holdNotice, "sent");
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

  await t.test("Answer only locates a matching decision, never a form on a stale or unrelated attempt", () => {
    const current: LoopRunView = { ...running, decisionStates: ["presented"] };
    value = { ...delivery(current, [completed, current]), hold: "decision", decision: "presented", decisionId: payload.decision };
    const action = />Answer<\/button>/;
    assert.match(preview(), action);
    activate = "Answer";
    const instructions = panel();
    assert.match(instructions, /parent composer.*decision.*If .*missing/s);
    assert.ok(instructions.includes(payload.decision));
    assert.doesNotMatch(instructions, /textarea|temperature|Celsius|Submit answer|form is open/);
    assert.equal(draft.text, "");
    assert.equal(mutations.length, 0);
    click("Select attempt");
    assert.doesNotMatch(panel(), action);
    click("Follow current work");
    assert.match(panel(), action);
    assert.doesNotMatch(preview(laterId.slice(5)), action);
    error = true;
    assert.doesNotMatch(preview(), action);
    error = false;
    value.incomplete = true;
    assert.doesNotMatch(panel(), action);
    value.incomplete = false;
    for (const [decision, label] of [
      ["interrupted", "Interrupted"], ["received", "Response received"], ["answered", "Decision answered"],
      ["reserved", "Resuming"], ["delivered", "Answer delivered"], ["blocked", "Blocked"],
    ] as const) {
      value = { ...delivery(running), hold: ["interrupted", "received", "blocked"].includes(decision) ? "decision" : "delivery", decision };
      const markup = preview();
      assert.match(markup, new RegExp(label));
      assert.doesNotMatch(markup, /Waiting for your decision|>Answer<|temperature/);
    }
  });

  await t.test("confirmation, owner decisions and release are separate saved facts", () => {
    value = delivery(completed);
    assert.match(panel(), /Pending confirmation/);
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
    value = { ...delivery(completed), hold: null, disposition: "owner-closed", checkoutReleased: true };
    assert.match(preview(), /Closed by owner.*Checkout released/s);
    assert.doesNotMatch(preview(), /Archive confirmed/);
    for (const checkoutReleased of [false, true]) {
      value = {
        ...delivery({ ...completed, title: "Archive: feature", phase: "Archive", outcome: null,
          closeout: { archiveConfirmed: true, checkoutReleased } }),
        disposition: "confirmed-archive", checkoutReleased, hold: checkoutReleased ? null : "archive-settling",
      };
      assert.match(panel(), checkoutReleased ? /Archive confirmed.*Checkout released/s : /Archive confirmed.*Checkout held/s);
      assert.doesNotMatch(panel(), /Pending confirmation/);
    }
  });

  await t.test("an inspection draft targets the selected attempt and never replaces an existing draft", () => {
    value = delivery(running, [completed, running]);
    preview();
    click("Select attempt");
    panel();
    assert.equal(draft.text, "");
    assert.deepEqual(copies, []);
    click("Draft inspection request");
    const request = draft.text;
    assert.ok(request.includes(earlyId) && request.includes(handoffId));
    assert.ok(!request.includes(laterId) && !request.includes(worker));
    for (const occupied of [
      { ...emptyDraft, text: "existing message" },
      { ...emptyDraft, text: "   " },
      { ...emptyDraft, attachments: [{ type: "localFile" as const, path: "fixture", name: "fixture", hostId: "fixture" }] },
    ]) {
      draft = emptyDraft;
      panel();
      draft = occupied; // The owner started editing between display and click.
      click("Draft inspection request");
      assert.equal(draft, occupied);
      panel();
      click("Copy inspection request");
      assert.equal(copies.at(-1), request);
    }
    draft = emptyDraft;
    threadId = "thr_fixture_other";
    assert.doesNotMatch(panel(), /Draft inspection request/);
    assert.equal(draft.text, "");
    threadId = owner;
    click("Follow current work");
  });

  await t.test("drafting and copying disclose Archive reconciliation before asking for exact status only", () => {
    const archive = { ...completed, phase: "Archive" as const, title: "Archive: feature", outcome: null };
    value = delivery(archive);
    const disclosure = /status may reconcile an existing Archive intent and release the checkout/i;
    const before = mutations.length;
    assert.match(preview(), disclosure);
    assert.match(panel(), disclosure);
    click("Draft inspection request");
    click("Copy inspection request");
    assert.equal(copies.at(-1), draft.text);
    assert.match(draft.text, disclosure);
    assert.ok(draft.text.includes(`bb openspec-loop status ${archive.runId} --json`));
    assert.match(draft.text, /only.*status.*do not advance or resume/i);
    assert.equal(mutations.length, before);
    draft = emptyDraft;
  });

  await t.test("only eligible current panel actions capture a Stop target, even across a successor", () => {
    value = delivery(running, [completed, running]);
    assert.doesNotMatch(preview(), /Stop worker/);
    click("Select attempt");
    assert.doesNotMatch(panel(), /Stop worker/);
    click("Follow current work");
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

  await t.test("session storage and panel failure preserve explicit selection in the preview", () => {
    panelAvailable = false;
    value = delivery(running, [completed, running]);
    rows = [{ kind: "handoff", id: handoffId, change: "feature", reason: "delivery" }];
    activate = `Open delivery feature ${handoffId}`;
    const fallback = banner();
    assert.match(fallback, /Side panel unavailable.*Apply: feature/s);
    assert.doesNotMatch(fallback, /Draft inspection|Stop worker/);
    preview();
    click("Select attempt");
    storageAvailable = false;
    assert.match(panel(), new RegExp(`Selected attempt.*${earlyId}`, "s"));
    click("Follow current work");
    storage.clear();
    assert.match(preview(), /Session storage unavailable/);
    click("Select attempt");
    assert.match(preview(), new RegExp(`Selected attempt.*${earlyId}`, "s"));
    activate = "Open in right panel";
    assert.match(preview(), /Side panel unavailable/);
    assert.deepEqual(opens.at(-1), opens[0]);
    assert.equal(storage.size, 0);
    assert.match(preview(), new RegExp(`Selected attempt.*${earlyId}`, "s"));
    click("Follow current work");
  });
});
