import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";
import type { Record as Handoff } from "../src/handoffs.ts";
import { continuation, currentAcceptance, mayAdvance, mayClear, mayDispatch, mayTrigger, soleDispatch, successor,
  type AdvanceStage, type DispatchStage, type Forms } from "../src/transition-policy.ts";
import { clearCommitForms, dispatchCommitForms, EvidenceConflict, reserveForms } from "../src/handoffs.ts";
import { advanceForms, dispatchForms, liveForms } from "../src/loop.ts";
import { submitForms } from "../src/phase-execution.ts";
import type { PhaseExecution } from "../src/execution-record.ts";
import { current, harness, lifecycleEvents, phaseCall, request, runPhase } from "./fixtures/workflow-harness.ts";

// Contract for the compare-and-swap ignore list in `sameRow` and `samePhase`. Each launching commit reads the row its
// caller saw and compares it with the fresh row inside an immediate transaction. Some fields are left out of that
// compare. This test writes one such field after every read the caller made and before the commit begins, so that the
// commit alone decides. A field added to the ignore list needs one new row in `cases`.

const grant = { ...request, continuePhases: true };
const next = { destination: "next", reason: "clean", checks: ["suite"] };
type Commit = "reservation" | "dispatch" | "clearance";
type Path = "parent" | "delegated";
type Verdict = "refuses" | "succeeds";
// One verdict per path, parent then delegated. A missing commit means the design table has no cell for it.
type Cells = { [commit in Commit]?: [Verdict, Verdict] };
type Side = "predecessor" | "successor";

interface Case {
  field: string;
  side?: Side;
  write: (e: PhaseExecution, row: Handoff) => void;
  // The saved value the write must leave behind, whether the commit refused or succeeded. Omitted when the
  // successor's own later inspections merge the fact back, so that only the commit's verdict is observable.
  view?: (e: PhaseExecution, row: Handoff) => unknown;
  cells: Cells;
}

const everywhere: Cells = {
  reservation: ["succeeds", "succeeds"], dispatch: ["succeeds", "succeeds"], clearance: ["succeeds", "succeeds"],
};
const nowhere: Cells = {
  reservation: ["refuses", "refuses"], dispatch: ["refuses", "refuses"], clearance: ["refuses", "refuses"],
};
const afterReservation = (cells: Cells): Cells => ({ dispatch: cells.dispatch, clearance: cells.clearance });
const quarantine = { at: 1, reason: "ambiguous-dispatch" as const, missing: [], recheck: { command: "recheck", instruction: "Inspect" } };
const sent = { state: "sent" as const, at: 1 };

const cases: Case[] = [
  { field: "quarantine", write: (_e, row) => { row.quarantine = quarantine; }, view: (_e, row) => row.quarantine, cells: nowhere },
  { field: "ownerStopped", write: (_e, row) => { row.ownerStopped = true; }, view: (_e, row) => row.ownerStopped, cells: nowhere },
  { field: "workerDeleted", side: "predecessor", write: e => { e.workerDeleted = true; }, view: e => e.workerDeleted,
    cells: { reservation: ["succeeds", "refuses"], dispatch: ["succeeds", "refuses"], clearance: ["succeeds", "refuses"] } },
  { field: "workerDeleted", side: "successor", write: e => { e.workerDeleted = true; }, view: e => e.workerDeleted,
    cells: { clearance: ["refuses", "refuses"] } },
  { field: "deletionProof", side: "predecessor", write: e => { e.deletionProof = { workerId: e.acknowledgedWorker!, checkedAt: 1 }; },
    view: e => e.deletionProof, cells: nowhere },
  ...(["predecessor", "successor"] as const).flatMap((side): Case[] => [
    { field: "notice", side, write: e => { e.notice = sent; }, view: e => e.notice, cells: side === "successor" ? afterReservation(everywhere) : everywhere },
    { field: "holdNotice", side, write: e => { e.holdNotice = sent; }, view: e => e.holdNotice, cells: side === "successor" ? afterReservation(everywhere) : everywhere },
    { field: "cleanup", side, write: e => { e.cleanup = { state: "uncertain", at: 1 }; }, view: e => e.cleanup,
      cells: side === "successor" ? afterReservation(everywhere) : everywhere },
  ]),
  // An inspection that saved fewer facts than the proof carries still merges with it. Later inspections of the
  // successor restore the missing facts, so only the verdict is asserted.
  { field: "dispatchObservation (compatible)", side: "successor",
    write: e => {
      const observation = e.dispatchObservation;
      assert.equal(observation?.kind, "observed");
      delete observation.facts.accepted;
      delete observation.facts.identifiedAcceptance;
    },
    cells: { clearance: ["succeeds", "succeeds"] } },
  { field: "dispatchObservation (conflicting)", side: "successor", write: e => { e.dispatchObservation = { kind: "conflict" }; },
    view: e => e.dispatchObservation, cells: { clearance: ["refuses", "refuses"] } },
];

// Wraps the database so that a test can act after a caller's last read and before its commit begins. Every
// `db.transaction(...).immediate()` goes through `before`, which runs ahead of the transaction's own read.
function observedDatabase() {
  const real = new Database(":memory:");
  const hook: { before?: (kind: "dispatch" | "checked" | "other") => void } = {};
  const db = new Proxy(real, {
    get(target, key) {
      if (key === "transaction") return (fn: (...args: never[]) => unknown) => {
        const source = String(fn);
        // The dispatch transaction moves the submission to "dispatching". A compare-and-swap commit reads the fresh row,
        // checks the peer archive hold and saves it. A scenario that never sees its commit fails its `fired` assertion.
        const kind = source.includes('"dispatching"') ? "dispatch" : source.includes("peer(") && source.includes("save(") ? "checked" : "other";
        const inner = target.transaction(fn);
        const immediate = (...args: never[]) => {
          hook.before?.(kind);
          return (inner.immediate as (...args: never[]) => unknown)(...args);
        };
        return Object.assign((...args: never[]) => (inner as (...args: never[]) => unknown)(...args), { immediate });
      };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { db, hook };
}

async function scenario(t: TestContext, commit: Commit, path: Path, c: Case) {
  const watch = observedDatabase();
  const f = harness(t, watch.db);
  f.hooks.send = () => {};
  const { handoff, runId } = (await f.api.start("parent", path === "delegated" ? grant : request))!;
  const { h, thread, r, stage } = await runPhase(f, handoff);
  await phaseCall(f, thread, { action: "result", handoff, attempt: r.args.attempt, phase: stage, result: next });
  h.calls[0].status = "succeeded";
  const event = { thread: await f.bb.sdk.threads.get({ threadId: thread }), outcome: "completed" as const, lastAssistantText: null };
  // A delegated completion launches its successor itself. A parent advance launches it on request.
  const transition = async () => {
    if (path === "delegated") await f.api.execution.settled(event);
    else { await f.api.execution.settled(event); await f.api.advance("parent", runId); }
  };
  const attempts = () => current(f, handoff).executions!;
  const grants = () => current(f, handoff).writerEvidence.grants.length;
  // Each commit is recognised by the saved row the caller is about to commit against.
  const due = (kind: "dispatch" | "checked" | "other", row: Handoff) => {
    const e = row.executions ?? [];
    switch (commit) {
      case "reservation": return kind === "checked" && e.length === 1 && e[0].completion?.kind === "completed";
      case "dispatch": return kind === "dispatch" && e.length === 2 && e[1].dispatchedAt === undefined;
      case "clearance": return kind === "checked" && e.length === 2 && row.boundRunId === e[1].id && !row.clearance;
    }
  };
  let fired = 0;
  let written: unknown;
  const arm = () => {
    watch.hook.before = kind => {
      const body = (f.db.prepare("SELECT body FROM workflow_handoffs WHERE id=?").get(handoff) as { body: string }).body;
      const row = JSON.parse(body) as Handoff;
      if (fired || !due(kind, row)) return;
      fired++;
      const e = c.side === "successor" ? row.executions![1] : row.executions![0];
      c.write(e, row);
      written = c.view?.(e, row);
      f.db.prepare("UPDATE workflow_handoffs SET body=? WHERE id=?").run(JSON.stringify(row), handoff);
    };
  };
  let error: unknown;
  let granted = 0;
  if (commit === "clearance") {
    await transition();
    assert.equal(attempts().length, 2);
    assert.equal(f.dispatches.length, 2);
    granted = grants();
    arm();
    try { await runPhase(f, handoff); } catch (thrown) { error = thrown; }
  } else {
    arm();
    try { await transition(); } catch (thrown) { error = thrown; }
  }
  watch.hook.before = undefined;
  assert.equal(fired, 1, "the write must land immediately before the " + commit + " commit");
  const saved = current(f, handoff);
  const kept = c.side === "successor" ? saved.executions![1] : saved.executions![0];
  if (c.view) assert.deepEqual(c.view(kept, saved), written, "the concurrent write survives the commit");
  return { f, saved, granted, error, handoff };
}

for (const commit of ["reservation", "dispatch", "clearance"] as const) {
  for (const path of ["parent", "delegated"] as const) {
    for (const c of cases) {
      const verdict = c.cells[commit]?.[path === "parent" ? 0 : 1];
      if (!verdict) continue;
      test(commit + " commit by " + path + " " + (c.side ?? "row") + " " + c.field + " " + verdict, async t => {
        const { f, saved, granted, error } = await scenario(t, commit, path, c);
        const refused = verdict === "refuses";
        switch (commit) {
          case "reservation":
            assert.equal(saved.executions!.length, refused ? 1 : 2);
            assert.equal(f.dispatches.length, refused ? 1 : 2);
            break;
          case "dispatch":
            assert.equal(saved.executions![1].dispatchedAt === undefined, refused);
            assert.equal(f.dispatches.length, refused ? 1 : 2);
            break;
          case "clearance":
            assert.equal(saved.writerEvidence.grants.length, refused ? granted : granted + 1);
            assert.equal(saved.clearance?.call === saved.executions![1].call, !refused);
            assert.equal(error === undefined, !refused, String(error));
            break;
        }
      });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Policy cases. A row captured from a real delivery passes each stage. A case then breaks one fact and expects exactly
// the refusal the policy gives. The compare and the callers' earlier checks can refuse the same state first, so these
// cases call the policy directly.

type Loose = any;
type Base = "completed" | "reserved" | "dispatched";
interface World {
  row: Loose;
  // The subject attempt: the completed run for an advance, otherwise the current attempt.
  attempt: Loose;
  prior: Loose;
  run: string;
  by: Path;
  expired?: boolean;
  now: number;
  input?: { attempt: string; phase: string };
  worker?: string;
  archivedAt?: number | null;
  acceptance?: Loose;
  // The broken fact. `mayTrigger` answers yes or no, so the case supplies the name for its refusal.
  broken?: string;
}
const sentinel = { kind: "conflict" } as const;
const marker = { at: 1, evidence: "denied", call: "call", worker: "worker" };
// Breaks the one fact. A violation must not break any other fact of the same action.
const violate: { [fact: string]: (w: World) => void } = {
  "not-requested": w => { w.row.request.continuePhases = false; },
  revoked: w => { w.row.delegationRevoked = true; },
  closed: w => { w.row.closed = { at: 1 }; },
  stopped: w => { w.row.ownerStopped = true; },
  quarantined: w => { w.row.quarantine = { at: 1, reason: "ambiguous-dispatch", missing: [] }; },
  intent: w => { w.row.intent = { id: "intent" }; },
  outcome: w => { w.row.outcome = { kind: "success" }; },
  decision: w => { w.row.decision = { question: "Which?" }; },
  bound: w => { w.row.boundRunId = "other"; },
  unbound: w => { delete w.row.boundRunId; },
  "not-reserved": w => { w.row.submission.state = "dispatching"; },
  lease: w => { w.expired = true; w.row.submission.leaseUntil = w.now + 1000; },
  moved: w => { w.run = "another-run"; },
  missing: w => { w.row.executions = []; },
  "other-attempt": w => { w.input = { ...w.input!, attempt: "another-attempt" }; },
  "other-phase": w => { w.input = { ...w.input!, phase: "Archive" }; },
  "bound-elsewhere": w => { w.row.boundRunId = "other"; },
  detached: w => { w.worker = "another-worker"; },
  unfinished: w => { delete w.attempt.completion; },
  finished: w => { w.attempt.completion = { kind: "completed", at: 1 }; },
  "not-completed": w => { w.attempt.completion = { kind: "failed", at: 1 }; },
  "not-settled": w => { w.attempt.completion = { kind: "cancelled", at: 1 }; },
  // The run's own acceptance follows its phase, so that the acceptance stays current.
  archive: w => {
    w.attempt.phase = "Archive";
    if (w.acceptance?.run !== w.attempt.id) return;
    w.acceptance.phase = "Archive";
    w.row.latest.phase = "Archive";
  },
  "no-grant": w => { w.attempt.continuePhases = false; },
  held: w => { w.attempt.launchHeld = true; },
  deleted: w => { w.attempt.workerDeleted = true; },
  archived: w => { w.archivedAt = 5; },
  cancelled: w => { w.attempt.cancellation = { workerId: "worker", source: "external", at: 1 }; },
  denied: w => {
    w.attempt.attachment ??= { workerId: "worker" };
    w.attempt.latePermission = { ...marker, worker: w.attempt.attachment.workerId, call: w.attempt.call };
  },
  unobserved: w => { w.attempt.dispatchObservation = sentinel; },
  dispatched: w => { w.attempt.dispatchedAt = 1; },
  "dispatch-recorded": w => { w.attempt.dispatchedAt = 0; },
  "acceptance-changed": w => { w.acceptance = { ...w.acceptance, fingerprint: "changed" }; },
  "predecessor-missing": w => { w.attempt.predecessor = "gone"; },
  "predecessor-unaccepted": w => { w.row.acceptances = []; },
  "predecessor-no-grant": w => { w.prior.continuePhases = false; },
  "predecessor-held": w => { w.prior.launchHeld = true; },
  "predecessor-deleted": w => { w.prior.workerDeleted = true; },
  "predecessor-cancelled": w => { w.prior.cancellation = { workerId: "worker", source: "external", at: 1 }; },
  "predecessor-not-completed": w => { w.prior.completion = { kind: "failed", at: 1 }; },
  "predecessor-unobserved": w => { w.prior.dispatchObservation = sentinel; },
  "predecessor-no-turn": w => { delete w.prior.dispatch.turnId; },
  "predecessor-denied": w => { w.prior.latePermission = { ...marker, worker: w.prior.attachment.workerId, call: w.prior.call }; },
};

// The real rows each stage starts from, as the commits read them: the completed run before its successor is
// reserved, the reserved successor before dispatch, and the dispatched successor before its first clearance.
const rows: { [key: string]: Promise<{ [base in Base]: Handoff }> } = {};
function baseRows(t: TestContext, path: Path) {
  return rows[path] ??= (async () => {
    const take = async (commit: Commit) => {
      let row: Handoff | undefined;
      await scenario(t, commit, path, { field: "capture", write: (_e, saved) => { row = structuredClone(saved); }, cells: {} });
      return row!;
    };
    return { completed: await take("reservation"), reserved: await take("dispatch"), dispatched: await take("clearance") };
  })();
}

function world(row: Handoff, base: Base, by: Path): World {
  const r = structuredClone(row) as Loose;
  const attempts = r.executions as Loose[];
  const attempt = base === "completed" ? attempts[0] : attempts[1];
  const prior = attempts[0];
  const accepted = currentAcceptance(r, prior.id);
  return { row: r, attempt, prior, run: prior.id, by, now: Date.now(), acceptance: accepted,
    input: { attempt: attempt.attempt, phase: attempt.phase }, worker: attempt.attachment?.workerId, archivedAt: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Action tables. Each launching action has one ordered list. Every stage of the action evaluates it within the stage's
// limits, and each caller maps the refusing fact to its own form. For every stage and both kinds of transition, a case
// breaks one fact of the list on a captured row and expects that fact in the caller's form, or no refusal where the
// entry does not apply to the path or lies beyond the stage's limits. Removing an entry, a limit or a form fails a case.

interface ActionStage {
  name: string;
  base: Base;
  call: (w: World) => { fact: string; form: string } | undefined;
  // The facts the stage evaluates. Omitted: the whole list.
  evaluates?: (fact: string) => boolean;
  // The caller's forms, written out: "fact:form" words and "*:form" for the default. One string per path, or one for both.
  forms: string | { [path in Path]: string };
  prepare?: (w: World) => void;
  paths?: Path[];
}
interface Action {
  name: string;
  // The list in order. A trailing "@D" limits the fact to delegated transitions.
  list: string[];
  stages: ActionStage[];
  // Breaking a fact can break an earlier one too. The key is "<path> <fact>", the value the fact that refuses first.
  shadowed?: { [key: string]: string };
  // Facts left out of the list for a reason in the design. Every stage must let them pass.
  outside?: string[];
}

const replaceAcceptance = (w: World) => { w.row.acceptances = w.row.acceptances.map((a: Loose) => ({ ...a, fingerprint: "replaced" })); };
const formOf = (forms: ActionStage["forms"], path: Path, fact: string) => {
  const words = Object.fromEntries((typeof forms === "string" ? forms : forms[path]).split(" ").map(word => word.split(":")));
  return words[fact] ?? words["*"];
};
const facts = (words: string) => words.split(" ");

// A completion that is neither completed nor failed is also not completed, so a delegated transition refuses on that.
const advanceAction: Action = {
  name: "advance",
  list: [...facts("moved closed unfinished quarantined intent"),
    ...facts("archive not-completed no-grant revoked not-requested held deleted unobserved predecessor-no-turn").map(f => f + "@D"),
    ...facts("stopped cancelled not-settled bound-elsewhere decision denied acceptance-changed")],
  shadowed: { "delegated not-settled": "not-completed" },
  stages: (["lookup", "progress", "resume", "reserve"] as AdvanceStage[]).map((name): ActionStage => ({
    name, base: "completed",
    // `lookup` and `progress` run before `progress` reads the acceptance.
    call: w => mayAdvance(w.row, w.run, w.by, name, (name === "reserve" ? reserveForms[w.by] : name === "progress"
      ? advanceForms.progress[w.by] : advanceForms[name]) as Forms<string>, name === "resume" || name === "reserve" ? w.acceptance : undefined),
    evaluates: name === "lookup" ? fact => fact === "moved" || fact === "closed"
      : name === "progress" ? fact => fact !== "denied" && fact !== "acceptance-changed" : undefined,
    forms: {
      lookup: "*:report",
      progress: {
        parent: "intent:reconcile stopped:settle cancelled:settle not-settled:settle decision:settle *:report",
        delegated: "stopped:settle cancelled:settle not-settled:settle decision:settle *:report",
      },
      resume: "intent:status quarantined:quarantined *:report",
      reserve: {
        parent: "stopped:moved closed:moved moved:moved quarantined:quarantined *:changed",
        delegated: "stopped:moved closed:moved moved:moved quarantined:quarantined not-requested:delegation revoked:delegation " +
          "no-grant:delegation held:delegation deleted:delegation cancelled:delegation not-completed:delegation *:changed",
      },
    }[name],
  })),
};

function actionTable(action: Action) {
  const entries = action.list.map(word => word.split("@"));
  for (const path of ["parent", "delegated"] as const) {
    const applies = (fact: string) => entries.some(([name, only]) => name === fact && (!only || path === "delegated"));
    for (const stage of action.stages.filter(stage => !stage.paths || stage.paths.includes(path))) {
      const label = action.name + " " + path + " " + stage.name;
      const fresh = async (t: TestContext) => {
        const w = world((await baseRows(t, path))[stage.base], stage.base, path);
        stage.prepare?.(w);
        return w;
      };
      const evaluated = (fact: string) => applies(fact) && (!stage.evaluates || stage.evaluates(fact));
      test(label + " passes the captured row", async t => {
        assert.equal(stage.call(await fresh(t)), undefined);
      });
      for (const [fact] of entries) {
        const refusing = action.shadowed?.[path + " " + fact] ?? fact;
        const expected = evaluated(fact) && evaluated(refusing) ? { fact: refusing, form: formOf(stage.forms, path, refusing) } : undefined;
        const outcome = expected ? "refuses as " + expected.form : !applies(fact) ? "does not apply" : "is beyond the stage";
        test(label + " " + fact + " " + outcome, async t => {
          const w = await fresh(t);
          violate[fact](w);
          w.broken = fact;
          assert.deepEqual(stage.call(w), expected);
        });
      }
      for (const fact of action.outside ?? []) test(label + " " + fact + " is outside the list", async t => {
        const w = await fresh(t);
        (fact === "acceptance-replaced" ? replaceAcceptance : violate[fact])(w);
        assert.equal(stage.call(w), undefined);
      });
    }
  }
}
actionTable(advanceAction);

// `successor` reads the acceptance after `progress`, so `progress` leaves `acceptance-changed` to the stages that
// receive it, even when a caller passes the acceptance. `resume` refuses the same replaced acceptance.
for (const path of ["parent", "delegated"] as const) {
  test("advance " + path + " progress leaves acceptance-changed to the stages that receive the acceptance", async t => {
    const w = world((await baseRows(t, path)).completed, "completed", path);
    w.acceptance = { ...w.acceptance, fingerprint: "changed" };
    assert.equal(mayAdvance(w.row, w.run, w.by, "progress", advanceForms.progress[path] as Forms<string>, w.acceptance), undefined);
    assert.equal(mayAdvance(w.row, w.run, w.by, "resume", advanceForms.resume as Forms<string>, w.acceptance)?.fact, "acceptance-changed");
  });
}

const delegationForms = "not-requested:delegation revoked:delegation predecessor-no-grant:delegation predecessor-held:delegation " +
  "predecessor-deleted:delegation predecessor-cancelled:delegation predecessor-not-completed:delegation";
const dispatchShared = facts("missing quarantined closed stopped intent bound not-reserved dispatched finished lease");
const dispatchDelegated = facts("predecessor-missing predecessor-unaccepted not-requested revoked predecessor-no-grant " +
  "predecessor-held predecessor-deleted predecessor-cancelled predecessor-not-completed predecessor-unobserved " +
  "predecessor-no-turn predecessor-denied");
// No dispatch stage has the acceptance `progress` read, the decision check stays in `phaseStep`, the reservation proves
// the successor's grant, and a denial needs a completion that `finished` refuses first.
const dispatchAction: Action = {
  name: "dispatch",
  list: [...dispatchShared.slice(0, 8), "dispatch-recorded", ...dispatchShared.slice(8), ...dispatchDelegated.map(f => f + "@D")],
  outside: ["acceptance-replaced", "decision", "no-grant", "denied"],
  stages: (["unbound", "launch", "submit", "delegated-launch", "dispatch"] as DispatchStage[]).map((name): ActionStage => ({
    name, base: "reserved",
    // `completeUnbound` recovers an expired reservation.
    prepare: name === "unbound" ? w => { w.row.submission.leaseUntil = 0; } : undefined,
    call: w => mayDispatch(w.row, name, (name === "dispatch" ? dispatchCommitForms : name === "submit" ? submitForms
      : dispatchForms[name]) as Forms<string>, { expired: name === "unbound" || w.expired, now: w.now }),
    evaluates: name === "delegated-launch" ? fact => dispatchDelegated.includes(fact)
      : name === "dispatch" ? undefined : fact => dispatchShared.includes(fact),
    forms: {
      unbound: "*:skip",
      launch: "*:report",
      submit: "*:skip",
      "delegated-launch": "predecessor-missing:predecessor predecessor-unaccepted:predecessor " + delegationForms + " *:delegated",
      dispatch: "quarantined:quarantined " + delegationForms + " *:skip",
    }[name],
    // Only a delegated reservation reaches the delegated launch handler.
    paths: name === "delegated-launch" ? ["delegated"] : undefined,
  })),
};
actionTable(dispatchAction);

const clearanceFacts = facts("not-requested revoked predecessor-no-grant predecessor-held predecessor-deleted predecessor-cancelled " +
  "predecessor-not-completed predecessor-unobserved predecessor-no-turn intent predecessor-denied");
// The decision check stays in `phaseStep`, the reservation proves the successor's grant, and the current attempt has no
// denial before its first clearance.
const clearAction: Action = {
  name: "clear",
  list: [...facts("quarantined missing other-attempt closed stopped outcome unbound other-phase detached bound-elsewhere " +
    "finished cancelled"), ...clearanceFacts.map(f => f + "@D")],
  outside: ["decision", "no-grant", "denied"],
  stages: [
    // A repeated begin, `opened`, `result` and the Archive actions: the clearance entries do not apply.
    { name: "live", clearing: false }, { name: "live new-clearance", clearing: true }, { name: "clear" },
  ].map(({ name, clearing }): ActionStage => ({
    name, base: "dispatched",
    call: w => name === "clear" ? mayClear(w.row, "clear", clearCommitForms, { input: w.input, worker: w.worker })
      : mayClear(w.row, "live", liveForms, { input: w.input, worker: w.worker, clearing }),
    evaluates: clearing === false ? fact => !clearanceFacts.includes(fact) : undefined,
    // Every other fact of the clearance is limited to delegated transitions and takes the delegated default.
    forms: name === "clear" ? delegationForms + " *:changed" : (() => {
      const mapped = "quarantined:quarantined missing:unbound other-attempt:unbound closed:unbound stopped:unbound " +
        "outcome:unbound unbound:unbound other-phase:phase detached:detached bound-elsewhere:detached finished:detached " +
        "cancelled:detached " + delegationForms;
      return { parent: mapped + " *:detached", delegated: mapped + " *:delegated" };
    })(),
  })),
};
actionTable(clearAction);

// The completion trigger's own list. It selects only a delegated transition and answers yes or no, so the case supplies
// the broken fact's name for its refusal.
actionTable({
  name: "trigger",
  list: facts("no-grant held not-completed archive unobserved deleted archived"),
  stages: [{ name: "completion", base: "completed", paths: ["delegated"], forms: "*:skip",
    call: w => mayTrigger(w.row, w.attempt, w.archivedAt) ? undefined : { fact: w.broken!, form: "skip" } }],
});

// A delegated transition is held while the original launch has not confirmed the attempt's attachment, as it is while a
// failed launch holds the attempt. The captured rows carry the original launch's own confirmation, so the case removes it.
test("an attached attempt with a grant and no confirmation refuses as held at advance, dispatch and clearance", async t => {
  const { completed, reserved, dispatched } = await baseRows(t, "delegated");
  const unconfirmed = (row: Handoff) => {
    const w = world(row, row === completed ? "completed" : row === reserved ? "reserved" : "dispatched", "delegated");
    assert.equal(w.prior.continuePhases, true);
    assert.equal(w.prior.attachment.confirmed, true);
    return w;
  };
  const advance = (w: World) => mayAdvance(w.row, w.run, w.by, "reserve", reserveForms.delegated as Forms<string>, w.acceptance);
  const dispatch = (w: World) => mayDispatch(w.row, "delegated-launch", dispatchForms["delegated-launch"] as Forms<string>,
    { expired: false, now: w.now });
  const clear = (w: World) => mayClear(w.row, "clear", clearCommitForms, { input: w.input, worker: w.worker });
  const cases: [string, Handoff, (w: World) => { fact: string; form: string } | undefined, string][] = [
    ["advance", completed, advance, "held"], ["dispatch", reserved, dispatch, "predecessor-held"],
    ["clearance", dispatched, clear, "predecessor-held"],
  ];
  for (const [name, row, call, fact] of cases) {
    const w = unconfirmed(row);
    assert.equal(call(w), undefined, name + " passes the confirmed row");
    delete w.prior.attachment.confirmed;
    assert.deepEqual(call(w), { fact, form: "delegation" }, name);
  }
  // A parent advance has no grant to prove.
  const parent = unconfirmed(completed);
  delete parent.prior.attachment.confirmed;
  parent.by = "parent";
  assert.equal(mayAdvance(parent.row, parent.run, parent.by, "reserve", reserveForms.parent as Forms<string>, parent.acceptance), undefined);
});

// ---------------------------------------------------------------------------------------------------------------------
// The reservation callback lets a restored quarantine resume, so only the policy refuses one that lands in the commit.
test("reservation commit refuses a quarantine that was restored concurrently", async t => {
  const restored = { at: 1, evidence: "Verified exact BB worker" };
  const c: Case = { field: "restored quarantine", write: (_e, row) => { row.quarantine = { ...quarantine, restored }; },
    view: (_e, row) => row.quarantine, cells: {} };
  for (const path of ["parent", "delegated"] as const) {
    const { f, saved, error } = await scenario(t, "reservation", path, c);
    // A delegated transition runs in the settlement callback, which reports no error to the test.
    if (path === "parent") assert.match(String(error), /The Loop attempt is quarantined\./);
    assert.equal(saved.executions!.length, 1);
    assert.equal(f.dispatches.length, 1);
  }
});

// Worker archival is read once, from the fresh thread at the completion trigger. Later stages accept a retired worker.
for (const archived of [true, false]) test("a completion from a worker that is " + (archived ? "archived" : "not archived") + " " +
    (archived ? "does not start" : "starts") + " its delegated successor", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", grant))!;
  const { h, thread, r, stage } = await runPhase(f, handoff);
  await phaseCall(f, thread, { action: "result", handoff, attempt: r.args.attempt, phase: stage, result: next });
  h.calls[0].status = "succeeded";
  if (archived) f.workers.get(thread)!.archived = true;
  await f.api.execution.settled({ thread: await f.bb.sdk.threads.get({ threadId: thread }), outcome: "completed", lastAssistantText: null });
  assert.equal(current(f, handoff).executions!.length, archived ? 1 : 2);
  assert.equal(f.dispatches.length, archived ? 1 : 2);
});

// The status projection of a full delivery's grant. Its terms are named parts of the advance list, and it keeps its own
// for any completion or diagnostic on the current attempt. Its decision term exempts the hold that the current attempt
// was reserved to clear. It ignores worker deletion and binding.
const projection: [label: string, expected: ReturnType<typeof continuation>, change: (w: World) => void][] = [
  ["unbroken", "granted", () => {}],
  ["no request grant", "explicit", w => violate["not-requested"](w)],
  ["closed", "ended", w => violate.closed(w)],
  ["archive intent", "ended", w => violate.intent(w)],
  ["archive phase", "ended", w => violate.archive(w)],
  ["revoked", "revoked", w => violate.revoked(w)],
  ["owner stop", "revoked", w => violate.stopped(w)],
  ["cancellation", "revoked", w => violate.cancelled(w)],
  ["no attempt grant", "suspended", w => violate["no-grant"](w)],
  ["quarantine", "suspended", w => violate.quarantined(w)],
  ["completion", "suspended", w => violate.finished(w)],
  ["launch hold", "suspended", w => violate.held(w)],
  ["diagnostic", "suspended", w => { w.attempt.diagnostic = "refused"; }],
  ["saved denial", "suspended", w => violate.denied(w)],
  ["decision without reservation", "suspended", w => { w.row.decisions = [{ id: "decision", answer: "yes" }]; }],
  ["decision awaiting the owner", "suspended", w => violate.decision(w)],
  ["decision hold", "suspended", w => { w.row.interrupted = { hold: { id: "hold" } }; }],
  ["hold the current attempt clears", "granted", w => {
    w.row.interrupted = { hold: { id: "hold" } };
    w.row.args.interrupted = { hold: { id: "hold" } };
  }],
  // Projection-only choices: these refuse a launching stage but not the reported value.
  ["worker deleted", "granted", w => violate.deleted(w)],
  ["unbound", "granted", w => violate.unbound(w)],
  ["reserved decision", "granted", w => { w.row.decisions = [{ id: "decision", answer: "yes", reserved: { run: "run" } }]; }],
  // Earlier terms win: a closed handoff that was also stopped and cancelled is ended, not revoked or suspended.
  ["closed beats revoked and suspended", "ended", w => { violate.closed(w); violate.stopped(w); violate["no-grant"](w); }],
  ["revoked beats suspended", "revoked", w => { violate.stopped(w); violate.held(w); }],
  ["explicit beats ended", "explicit", w => { violate["not-requested"](w); violate.closed(w); }],
];
test("the status projection reports the grant from its own terms", async t => {
  const { dispatched } = await baseRows(t, "delegated");
  const reported = projection.map(([label, , change]) => {
    const w = world(dispatched, "dispatched", "delegated");
    change(w);
    return label + ": " + continuation(w.row);
  });
  assert.deepEqual(reported, projection.map(([label, expected]) => label + ": " + expected));
});

// A resume that adopts an interrupted baseline carries the hold it clears until its first clearance resolves it. The
// projection exempts that hold, as `phaseStep` does, so the grant reads `granted` while no parent action is pending.
test("the status projection reports the grant across a resume that adopts an interrupted baseline", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", grant))!;
  await runPhase(f, handoff, { destination: "iterate", reason: "Accepted", checks: [],
    findings: [{ location: "proposal.md", evidence: "Missing input", expected: "Record the input" }] });
  assert.equal(current(f, handoff).args.entry, "revise");
  const revise = await runPhase(f, handoff);
  const adopted = { ...f.snapshots.value, implementation: "partial implementation", full: "fixture-adopted" };
  f.snapshots.value = adopted;
  revise.h.calls[0].status = "failed";
  await assert.rejects(f.api.resume("parent", handoff), /pending baseline/i);
  const held = (await f.api.status("parent", handoff))!;
  await f.api.adopt("parent", handoff, held.attempt, held.interruptedBaseline!.decisionId, adopted.full);
  const resumed = await f.reload().resume("parent", handoff);
  const window = current(f, handoff);
  assert.ok(window.interrupted?.hold);
  assert.equal(window.args.interrupted?.hold?.id, window.interrupted.hold.id);
  assert.equal(window.executions!.at(-1)!.completion, undefined);
  assert.equal((await f.api.status("parent", handoff))!.execution.continuation, "granted");
  const review = f.publish(handoff, "Review");
  await phaseCall(f, review.calls[0].childThreadId!, { action: "begin", handoff, attempt: resumed.attempt, phase: "Review" });
  assert.equal(current(f, handoff).interrupted?.hold, undefined);
  assert.equal((await f.api.status("parent", handoff))!.execution.continuation, "granted");
});

// Sole-dispatch attribution refuses only a conflicting observation. A missing one adds nothing.
test("sole dispatch refuses only a conflicting observation", () => {
  const observed = { kind: "observed", facts: {} } as const;
  assert.deepEqual([undefined, observed, { kind: "conflict" } as const].map(observation => soleDispatch({ observation })),
    [true, true, false]);
});

// The successor that an accepted outcome names, with the order in which its refusals apply.
test("the accepted outcome names its successor or the first refusal", async t => {
  const { completed } = await baseRows(t, "parent");
  const run = (change: (w: World) => void) => {
    const w = world(completed, "completed", "parent");
    change(w);
    const out = successor(w.row, w.run);
    return out.refusal ?? out.target;
  };
  const acceptance = (w: World) => w.row.acceptances[0];
  const verdict = (w: World, result: unknown) => { acceptance(w).result = result; };
  const decide = (w: World, phase: string, destination: string, findings: unknown[] = []) => {
    w.attempt.phase = phase;
    acceptance(w).phase = phase;
    w.row.latest.phase = phase;
    verdict(w, { destination, reason: "fixture", findings, checks: [] });
  };
  const finding = [{ location: "fixture", evidence: "Case missing", expected: "Handle both cases" }];
  const revision = (w: World, answered = true) => {
    w.row.decisions = [{ id: "revise", operation: "revise", ...answered && { answer: "yes" } }];
    if (answered) { w.row.args.revisionId = "revise"; w.row.revisedDecision = "revise"; }
  };
  const native = (w: World) => { acceptance(w).blocker = { kind: "native-review" }; };
  const reported = {
    next: run(() => {}),
    unaccepted: run(w => { w.row.acceptances = []; }),
    stop: run(w => { acceptance(w).stop = true; }),
    denied: run(w => violate.denied(w)),
    // A stop outranks a denial, a denial outranks an escalation, and an escalation outranks a blocker.
    stopOverDenial: run(w => { acceptance(w).stop = true; violate.denied(w); }),
    denialOverEscalation: run(w => { violate.denied(w); verdict(w, { destination: "escalate", reason: "fixture" }); }),
    escalate: run(w => verdict(w, { destination: "escalate", reason: "fixture" })),
    escalationOverBlocker: run(w => { verdict(w, { destination: "escalate", reason: "fixture" }); acceptance(w).blocker = { kind: "checker-progress" }; }),
    blocker: run(w => { acceptance(w).blocker = { kind: "checker-progress" }; }),
    // Only a native Review blocker lets Review iterate into Revise.
    nativeIteratesToRevise: run(w => { decide(w, "Review", "iterate", finding); native(w); }),
    nativeToApply: run(native),
    otherBlockerIteratesToRevise: run(w => { decide(w, "Review", "iterate", finding); acceptance(w).blocker = { kind: "checker-progress" }; }),
    unanswered: run(w => revision(w, false)),
    answeredForApply: run(w => revision(w)),
    answeredForRevise: run(w => { decide(w, "Review", "iterate", finding); revision(w); }),
    answeredForReview: run(w => { decide(w, "Revise", "next"); revision(w); }),
    unansweredButBound: run(w => { decide(w, "Review", "iterate", finding); revision(w); delete w.row.decisions[0].answer; }),
    otherRevisionId: run(w => { decide(w, "Revise", "next"); revision(w); w.row.args.revisionId = "other"; }),
    otherRevisedDecision: run(w => { decide(w, "Revise", "next"); revision(w); w.row.revisedDecision = "other"; }),
  };
  assert.deepEqual(reported, {
    next: "Apply", unaccepted: "unaccepted", stop: "stop", denied: "denied", stopOverDenial: "stop", denialOverEscalation: "denied",
    escalate: "escalate", escalationOverBlocker: "escalate", blocker: "blocker",
    nativeIteratesToRevise: "Revise", nativeToApply: "blocker", otherBlockerIteratesToRevise: "blocker",
    unanswered: "revision", answeredForApply: "revision", answeredForRevise: "Revise", answeredForReview: "Review",
    unansweredButBound: "revision", otherRevisionId: "revision", otherRevisedDecision: "revision",
  });
  // The saved verdict is parsed and checked again: defaults fill in, and a verdict the phase cannot use throws.
  assert.equal(run(w => verdict(w, { destination: "next", reason: "fixture" })), "Apply");
  assert.throws(() => run(w => verdict(w, { destination: "elsewhere", reason: "fixture" })));
  assert.throws(() => run(w => verdict(w, { destination: "next", reason: "fixture", findings: finding })), /next requires zero findings/);
  assert.throws(() => run(w => decide(w, "Review", "iterate")), /iterate requires one or more findings/);
  assert.throws(() => run(w => decide(w, "Apply", "iterate", finding)), /not allowed for this phase/);
});

// Settlement refuses a delegated predecessor with competing activity at its own point, so the saved diagnostic names
// that refusal even when a later settlement check would also fail on the same read.
async function completed(f: ReturnType<typeof harness>, worker: string) {
  const thread = await f.bb.sdk.threads.get({ threadId: worker });
  return { thread, outcome: "completed" as const, lastAssistantText: null };
}

test("a late competing turn on a delegated predecessor is the successor's saved diagnostic", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const { h, thread, r, stage } = await runPhase(f, handoff);
  await phaseCall(f, thread, { action: "result", handoff, attempt: r.args.attempt, phase: stage, result: next });
  h.calls[0].status = "succeeded";
  f.hooks.providers = () => {
    if (current(f, handoff).predecessor !== runId) return;
    f.hooks.events = worker => lifecycleEvents(worker, "another");
  };
  const event = await completed(f, thread);
  await f.api.execution.settled(event);
  await f.reload().execution.settled(event);
  const saved = current(f, handoff);
  assert.equal(f.dispatches.length, 1);
  assert.equal(saved.submission?.state, "reserved");
  assert.equal(saved.executions!.length, 2);
  assert.match(saved.executions![1].diagnostic ?? "", /Competing activity on delegated predecessor/);
});

// The delegated successor's first call refuses at the same point and saves the refusal.
test("a competing turn on a delegated predecessor is the successor's saved begin refusal", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", grant))!;
  const { h, thread, r, stage } = await runPhase(f, handoff);
  await phaseCall(f, thread, { action: "result", handoff, attempt: r.args.attempt, phase: stage, result: next });
  h.calls[0].status = "succeeded";
  f.hooks.beforeSpawn = () => { f.hooks.events = worker => worker === thread ? lifecycleEvents(worker, "another") : []; };
  await f.api.execution.settled(await completed(f, thread));
  assert.equal(f.dispatches.length, 2);
  await assert.rejects(runPhase(f, handoff));
  const saved = current(f, handoff);
  assert.equal(saved.executions!.length, 2);
  assert.equal(saved.writerEvidence.grants.length, 1);
  assert.match(saved.beginRefusal?.error ?? "", /Competing activity on delegated predecessor/);
});

// ---------------------------------------------------------------------------------------------------------------------
// Orderings in which an action's list refuses at an earlier stage than before. Each case asserts the saved row and the
// dispatch count, which stay as they were, and the parent cases also assert what the caller returns.
async function acceptedRun(f: ReturnType<typeof harness>, handoff: string) {
  const { h, thread, r, stage } = await runPhase(f, handoff);
  await phaseCall(f, thread, { action: "result", handoff, attempt: r.args.attempt, phase: stage, result: next });
  h.calls[0].status = "succeeded";
  return completed(f, thread);
}

test("advance: a delegated predecessor whose worker is deleted during settlement reserves nothing", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", grant))!;
  const event = await acceptedRun(f, handoff);
  const peer = f.reload();
  let deleted = false;
  f.hooks.workerMetadata = async () => {
    if (deleted) return;
    deleted = true;
    await peer.execution.settled({ ...event, outcome: "deleted" });
  };
  await f.api.execution.settled(event);
  const saved = current(f, handoff);
  assert.ok(deleted);
  assert.equal(saved.executions![0].workerDeleted, true);
  assert.equal(saved.executions!.length, 1);
  assert.equal(f.dispatches.length, 1);
});

test("advance: an acceptance superseded during settlement returns a report and reserves nothing", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff, runId } = (await f.api.start("parent", request))!;
  await f.api.execution.settled(await acceptedRun(f, handoff));
  let superseded = false;
  f.hooks.workerMetadata = () => {
    if (superseded) return;
    superseded = true;
    f.store.update(current(f, handoff), row => { row.acceptances = row.acceptances!.map(a => ({ ...a, superseded: true })); });
  };
  const reported = await f.api.advance("parent", runId);
  const saved = current(f, handoff);
  assert.ok(superseded);
  assert.equal(reported.state, "completed");
  assert.equal(reported.submissionDiagnostic, undefined);
  assert.equal(saved.executions!.length, 1);
  assert.equal(f.dispatches.length, 1);
});

// A parent advance whose launch gate refuses leaves a reserved successor. A recovering resume then meets another
// recoverer's dispatch, written after its own `unbound` check and before its fresh read at `launch`.
async function recoveredAdvance(t: TestContext, quarantined: boolean) {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff, runId } = (await f.api.start("parent", request))!;
  await f.api.execution.settled(await acceptedRun(f, handoff));
  f.hooks.environment = () => ({ status: "provisioning" });
  assert.equal((await f.api.advance("parent", runId)).state, "reserved");
  delete f.hooks.environment;
  f.expireLease(handoff);
  let written = false;
  let permissionReads = 0;
  f.hooks.execution = (input: { threadId: string }) => { if (written && input.threadId === "parent") permissionReads++; };
  f.hooks.version = async () => {
    if (!written) {
      written = true;
      f.store.update(current(f, handoff), row => {
        const e = row.executions!.at(-1)!;
        e.dispatchedAt = Date.now();
        e.permissionMode = "auto";
        row.submission!.state = "dispatching";
      });
      if (quarantined) {
        const row = current(f, handoff);
        row.quarantine = quarantine;
        f.db.prepare("UPDATE workflow_handoffs SET body=? WHERE id=?").run(JSON.stringify(row), handoff);
      }
    }
    return "0.52.0";
  };
  const reported = await f.reload().resume("parent", handoff);
  assert.ok(written);
  return { f, handoff, reported, permissionReads, saved: current(f, handoff) };
}

test("dispatch: a recoverer whose fresh read shows another recoverer's dispatch reports before qualification", async t => {
  const { f, reported, permissionReads, saved } = await recoveredAdvance(t, false);
  assert.equal(reported.state, "held");
  assert.equal(permissionReads, 0);
  assert.equal(saved.submission?.state, "dispatching");
  assert.equal(saved.executions!.length, 2);
  assert.equal(f.dispatches.length, 1);
});

test("dispatch: a recoverer whose fresh read shows another recoverer's quarantined dispatch reports it held", async t => {
  const { f, reported, saved } = await recoveredAdvance(t, true);
  assert.equal(reported.state, "held");
  assert.equal(saved.quarantine?.reason, "ambiguous-dispatch");
  assert.equal(saved.executions!.length, 2);
  assert.equal(f.dispatches.length, 1);
});

// A delegated successor stays reserved while the launch gate refuses. Its predecessor's worker is then deleted, and a
// parent resume recovers the reservation after the lease. The delegated launch handler decides, after the launch gate
// and the permission-mode read, and saves its refusal as the attempt's diagnostic.
for (const variant of ["delegation", "gate", "permission"] as const)
test("dispatch: recovery of a delegated reservation with a deleted predecessor and " +
    { delegation: "a passing gate", gate: "a refusing gate", permission: "a changed permission mode" }[variant] +
    " saves " + { delegation: "the delegation refusal", gate: "the gate refusal", permission: "a rejected completion" }[variant], async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", grant))!;
  const event = await acceptedRun(f, handoff);
  f.hooks.snapshot = async () => {
    f.hooks.environment = () => ({ status: "provisioning" });
    delete f.hooks.snapshot;
    return f.snapshots.value;
  };
  await f.api.execution.settled(event);
  assert.equal(current(f, handoff).submission?.state, "reserved");
  await f.reload().execution.settled({ ...event, outcome: "deleted" });
  f.expireLease(handoff);
  if (variant !== "gate") delete f.hooks.environment;
  if (variant === "permission")
    f.hooks.execution = () => ({ model: "gpt-6.2-sol", reasoningLevel: "medium", permissionMode: "full" });
  const recovered = f.reload().resume("parent", handoff);
  const gate = "The pinned environment is not ready. Nothing is dispatched.";
  const changed = "The requested spawn permission mode differs from the delegated predecessor.";
  if (variant === "delegation")
    await assert.rejects(recovered, error => error instanceof EvidenceConflict && /^No current delegation from loop_/.test(error.message));
  else assert.deepEqual((({ state, submissionDiagnostic }) => ({ state, submissionDiagnostic }))(await recovered),
    { state: variant === "gate" ? "reserved" : "rejected", submissionDiagnostic: variant === "gate" ? gate : changed });
  const saved = current(f, handoff);
  const successor = saved.executions![1];
  assert.equal(saved.executions![0].workerDeleted, true);
  assert.equal(saved.submission?.state, "reserved");
  assert.equal(successor.completion?.kind, variant === "permission" ? "rejected" : undefined);
  if (variant === "delegation") assert.match(successor.diagnostic ?? "", /^Error: No current delegation from loop_/);
  else assert.equal(successor.diagnostic, variant === "gate" ? gate : changed);
  assert.equal(f.dispatches.length, 1);
});

// A delegated successor whose predecessor's worker was deleted after dispatch. Its first begin is a new clearance, which
// the clearance entries refuse on the row the call read, before any BB read of that begin.
test("clear: the first begin of a delegated successor whose predecessor was deleted is refused before its BB reads", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", grant))!;
  const event = await acceptedRun(f, handoff);
  await f.api.execution.settled(event);
  assert.equal(f.dispatches.length, 2);
  await f.reload().execution.settled({ ...event, outcome: "deleted" });
  let reads = 0;
  f.hooks.workerMetadata = () => { reads++; };
  const predecessor = current(f, handoff).executions![0].id;
  await assert.rejects(runPhase(f, handoff),
    error => error instanceof EvidenceConflict && error.message === "No current delegation from " + predecessor);
  const saved = current(f, handoff);
  assert.equal(saved.executions![0].workerDeleted, true);
  assert.equal(saved.beginRefusal?.error, "No current delegation from " + predecessor);
  assert.equal(saved.clearance, undefined);
  assert.equal(saved.writerEvidence.grants.length, 1);
  assert.equal(saved.executions!.length, 2);
  assert.equal(f.dispatches.length, 2);
  assert.equal(reads, 0);
});

// The clearance entries apply only to a new clearance, so predecessor cleanup never refuses a successor's later calls.
test("clear: deleting a delegated predecessor's worker after the successor's clearance does not refuse its result", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", grant))!;
  const event = await acceptedRun(f, handoff);
  await f.api.execution.settled(event);
  const r = current(f, handoff);
  const thread = f.publish(handoff, "Apply").calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff, attempt: r.args.attempt, phase: "Apply" });
  if (r.skills.Apply) await phaseCall(f, thread, { action: "opened", handoff, attempt: r.args.attempt, phase: "Apply" });
  assert.equal(current(f, handoff).writerEvidence.grants.length, 2);
  await f.reload().execution.settled({ ...event, outcome: "deleted" });
  await phaseCall(f, thread, { action: "result", handoff, attempt: r.args.attempt, phase: "Apply", result: next });
  const saved = current(f, handoff);
  assert.equal(saved.executions![0].workerDeleted, true);
  assert.equal(saved.acceptances!.length, 2);
  assert.equal(f.dispatches.length, 2);
});

// `live` evaluates the live-call entries for the call's attempt, phase and thread. A call that names another attempt or
// phase, or comes from a thread that is not the attached worker, is refused with the form that entry maps to.
test("clear: a phase call for another attempt, another phase or from another thread is refused", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", request))!;
  const r = current(f, handoff);
  const stage = r.executions![0].phase;
  const thread = f.publish(handoff, stage).calls[0].childThreadId!;
  const begin = { action: "begin", handoff, attempt: r.args.attempt, phase: stage };
  await assert.rejects(phaseCall(f, thread, { ...begin, attempt: "another-attempt" }),
    /^Error: Wait read-only for a current, bound Loop submission\.$/);
  await assert.rejects(phaseCall(f, thread, { ...begin, phase: stage === "Archive" ? "Apply" : "Archive" }),
    /^Error: Phase differs from the current Loop assignment\.$/);
  await assert.rejects(phaseCall(f, "child-another-worker", begin),
    /^Error: Wait read-only for a current, verified Loop attachment\.$/);
  const granted = current(f, handoff).writerEvidence.grants.length;
  await phaseCall(f, thread, begin);
  assert.equal(current(f, handoff).writerEvidence.grants.length, granted + 1);
});

// A repeated begin on a recorded clearance grants nothing new, so it skips the clearance entries and a deleted
// predecessor does not refuse it.
test("clear: a repeated begin of a delegated successor after its clearance is not refused for a deleted predecessor", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff } = (await f.api.start("parent", grant))!;
  const event = await acceptedRun(f, handoff);
  await f.api.execution.settled(event);
  const r = current(f, handoff);
  const thread = f.publish(handoff, "Apply").calls[0].childThreadId!;
  const begin = { action: "begin", handoff, attempt: r.args.attempt, phase: "Apply" };
  await phaseCall(f, thread, begin);
  assert.equal(current(f, handoff).writerEvidence.grants.length, 2);
  await f.reload().execution.settled({ ...event, outcome: "deleted" });
  await phaseCall(f, thread, begin);
  const saved = current(f, handoff);
  assert.equal(saved.executions![0].workerDeleted, true);
  assert.equal(saved.beginRefusal, undefined);
  assert.equal(saved.writerEvidence.grants.length, 2);
});

// A recoverer wins a reserved, never dispatched attempt only after the reserver's lease ends. `unbound` refuses before
// the recoverer qualifies anything, so an unexpired lease costs no BB read and dispatches nothing.
test("dispatch: a recoverer does not qualify or dispatch a reservation before its lease ends", async t => {
  const f = harness(t);
  f.hooks.send = () => {};
  const { handoff, runId } = (await f.api.start("parent", request))!;
  await f.api.execution.settled(await acceptedRun(f, handoff));
  f.hooks.environment = () => ({ status: "provisioning" });
  assert.equal((await f.api.advance("parent", runId)).state, "reserved");
  delete f.hooks.environment;
  let versionReads = 0;
  f.hooks.version = async () => { versionReads++; return "0.52.0"; };
  const waiting = await f.reload().resume("parent", handoff);
  assert.equal(waiting.state, "reserved");
  assert.equal(versionReads, 0);
  assert.equal(f.dispatches.length, 1);
  f.expireLease(handoff);
  await f.reload().resume("parent", handoff);
  assert.ok(versionReads > 0);
  assert.equal(f.dispatches.length, 2);
});
