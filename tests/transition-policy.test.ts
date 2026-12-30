import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";
import type { Record as Handoff } from "../src/handoffs.ts";
import type { PhaseExecution } from "../src/execution-record.ts";
import { current, harness, phaseCall, request, runPhase } from "./fixtures/workflow-harness.ts";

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
