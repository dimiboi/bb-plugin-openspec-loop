import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { test } from "node:test";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { PluginAppBuilder } from "@get-bb/plugin-sdk/app";
import { loopPreviewId, loopRunTabId, loopUiRpcContract, type LoopRunView } from "../src/ui-contract.ts";

const owner = "thr_fixture_parent";
const worker = "thr_fixture_worker";
const earlyId = "loop_12345678-4321-4321-8321-123456789abc";
const laterId = "loop_12345678-4321-4321-8321-123456789abd";
const completed: LoopRunView = {
  runId: earlyId, change: "feature", phase: "Review", title: "Review: feature", state: "completed", active: false, canStop: false,
  workerId: worker, reservedAt: 1, startedAt: 2, finishedAt: 1002, outcome: "next", blocker: null, closeout: null,
  selection: { provider: "codex", model: "fixture-model", reasoningLevel: "medium" },
  diagnostic: null, cancellation: null,
};
const running: LoopRunView = {
  ...completed, runId: laterId, active: true, canStop: true, state: "running",
  startedAt: Date.now(), finishedAt: null, outcome: null,
};

test("the registered Loop surfaces render their exact attempt, worker and Stop eligibility", async t => {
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
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    },
  });
  t.after(() => hooks.deregister());

  type Directive = Parameters<PluginAppBuilder["slots"]["messageDirective"]>[0];
  type Tab = Parameters<PluginAppBuilder["slots"]["experimental_tab"]>[0];
  type Composer = Parameters<PluginAppBuilder["composer"]["customize"]>[0];
  const directives: Directive[] = [];
  const tabs: Tab[] = [];
  const customizations: Composer[] = [];
  const { default: app } = await import("../app.tsx");
  app.setup({
    composer: { customize: (customization: Composer) => customizations.push(customization) },
    slots: {
      messageDirective: (directive: Directive) => directives.push(directive),
      experimental_tab: (tab: Tab) => tabs.push(tab),
      settingsSection: () => {},
    },
  } as unknown as PluginAppBuilder);
  assert.deepEqual(directives.map(directive => directive.id), ["openspec-loop-preview"]);
  assert.deepEqual(tabs.map(tab => tab.id), ["openspec-loop-run"]);
  const banners = customizations.flatMap(customization => customization.banners ?? []);
  assert.deepEqual(banners.map(banner => banner.id), ["active-runs", "closeout"]);

  const reads: { method: string; input: unknown }[] = [];
  const runs = new Map([[earlyId, completed], [laterId, running]]);
  Object.defineProperty(globalThis, "__bbPluginRuntime", {
    configurable: true,
    value: {
      react: { createElement },
      pluginSdkApp: {
        useBbNavigate: () => ({}),
        experimental_useAppPanel: () => ({}),
        useComposer: () => ({ scope: { kind: "thread", threadId: owner } }),
        experimental_Icon: () => null,
        experimental_CollapsibleStackCard: ({ children }: { children: ReactNode }) => createElement("aside", null, children),
        experimental_useRpcQuery: ({ contract, method, input }: {
          contract: unknown; method: string; input: { ownerThreadId?: string; runId?: string };
        }) => {
          reads.push({ method, input });
          if (method === "closeout") return { data: { rows: [{ id: "fixture", change: "feature", reason: "delivery" }] } };
          assert.equal(contract, loopUiRpcContract);
          if (method === "loopActiveRuns") return { data: { runs: [running] } };
          const run = input.ownerThreadId === owner && input.runId ? runs.get(input.runId) : undefined;
          return { data: { run: run ?? null } };
        },
        experimental_useRpcMutation: () => ({}),
      },
    },
  });
  t.after(() => Reflect.deleteProperty(globalThis, "__bbPluginRuntime"));

  function render(component: unknown, props?: Record<string, unknown>) {
    return renderToStaticMarkup(createElement(component as ComponentType, props));
  }
  const preview = (runId: string, threadId = owner) =>
    render(directives[0].component, { attributes: { run: runId }, message: { threadId } });
  const panel = (runId: string) => render(tabs[0].component, { threadId: owner, params: { runId } });

  assert.match(preview(earlyId), new RegExp(earlyId));
  assert.match(preview(earlyId), /Complete.*Loop result.*Next phase requested/s);
  assert.match(preview(earlyId), /Elapsed time since the BB turn started/);
  assert.doesNotMatch(preview(earlyId), new RegExp(laterId));
  assert.match(panel(earlyId), /Open worker thread thr_fixture_worker/);
  assert.doesNotMatch(panel(earlyId), /Stop worker/);
  assert.match(panel(laterId), /Stop worker/);
  assert.match(render(banners[0].component), /Active OpenSpec Loop runs.*Running/s);
  assert.match(render(banners[1].component), /feature/);
  assert.match(render(banners[1].component), /bb openspec-loop status fixture --json/);
  assert.doesNotMatch(render(banners[1].component), /<button/);
  assert.match(preview(earlyId, "thr_fixture_foreign"), /unavailable in this thread/);
  for (const [state, label] of [
    ["dispatching", "Dispatching"], ["held", "Held"], ["rejected", "Rejected before launch"],
  ] as const) {
    runs.set(earlyId, {
      ...completed, state, workerId: null, startedAt: null, outcome: null,
      diagnostic: state === "held" ? "Attachment is unverified." : null,
    });
    assert.match(preview(earlyId), new RegExp(label));
    const details = panel(earlyId);
    assert.doesNotMatch(details, /Stop worker|Open worker thread|thr_fixture_worker/);
  }
  for (const [state, label] of [["queued", "Queued"], ["attached", "Attached"]] as const) {
    runs.set(earlyId, { ...running, runId: earlyId, title: "Repair: feature", phase: "Apply", state,
      startedAt: null, canStop: state === "queued" });
    const details = panel(earlyId);
    assert.match(details, new RegExp(`Repair: feature.*${label}`, "s"));
    assert.doesNotMatch(details, /Elapsed time since/);
    if (state === "queued") assert.match(details, /Stop worker/);
    else assert.doesNotMatch(details, /Stop worker/);
  }
  runs.set(earlyId, { ...completed, state: "interrupted", outcome: "escalate", blocker: "permission" });
  const interrupted = panel(earlyId);
  assert.match(interrupted, /Interrupted.*Needs owner attention.*BB permission blocked/s);
  assert.doesNotMatch(interrupted, /bg-success\/60/);
  for (const checkoutReleased of [false, true]) {
    runs.set(earlyId, { ...completed, title: "Archive: feature", phase: "Archive", outcome: null,
      closeout: { archiveConfirmed: true, checkoutReleased } });
    assert.match(panel(earlyId), checkoutReleased ? /Archive confirmed.*Checkout released/s : /Archive confirmed.*Checkout held/s);
  }
  const count = reads.length;
  assert.match(preview("wfr_other"), /valid run attribute/);
  assert.match(panel("wfr_other"), /Open an exact Loop run/);
  assert.equal(reads.length, count);
  assert.ok(reads.some(read => read.method === "loopRunView" && JSON.stringify(read.input) ===
    JSON.stringify({ ownerThreadId: owner, runId: earlyId })));
});
