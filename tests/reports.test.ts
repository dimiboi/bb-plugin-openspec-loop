import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { BbPluginApi, MessageDispatchHookContext } from "@get-bb/plugin-sdk";
import Database from "better-sqlite3";
import { appendReport, deliverReports, reconcileReport, recordReportQueue, redeliverReport, reportAdmission } from "../src/reports.ts";
import { openRuns, type Report } from "../src/runs.ts";

function fixture(t: TestContext) {
  let db = new Database(":memory:");
  t.after(() => db.close());
  let runs = openRuns(db);
  const run = runs.start({ parentId: "parent", projectId: "project", environmentId: "env", hostId: "host", providerId: "codex",
    workspace: { checkout: "/work", planningRoot: "/work", changeDir: "/work/openspec/changes/fixture" } },
  { change: "fixture", brief: "Scope" });
  const completed = appendReport({ ...run, state: "completed", archivePath: "/archive/fixture" }, "report-id", "Archive confirmed");
  runs.save(completed);
  runs.release(run.id);

  type TextPart = { text: string; type: string; visibility?: "agent-only" };
  const content: TextPart[] = [{ text: completed.reports![0].text, type: "text" }];
  const currentContent = () => [{ type: "text", text: runs.get(run.id)!.reports![0].text }];
  type FixturePart = { type: string; text?: string; visibility?: "agent-only" } & Record<string, unknown>;
  const row = (id: string, originPluginId: string | null = "openspec-loop", content: FixturePart[] = currentContent(),
    senderThreadId: string | null = null) =>
    ({ id, originPluginId, senderThreadId, payload: { kind: "inline" }, threadId: run.parentId, content,
      waitingOn: { kind: "plugin", pluginId: "openspec-loop" } });
  const state = { fail: "" as "" | "before" | "after", copies: [] as ReturnType<typeof row>[],
    events: [] as { type: string; seq: number; data: object; threadId?: string }[],
    eventReads: [] as number[],
    onEventRead: undefined as ((afterSeq: number) => Promise<void>) | undefined,
    sends: 0, rechecks: 0 };
  async function admission(queuedMessages: ReturnType<typeof row>[] = [], originPluginId: string | null = "openspec-loop", parentId = run.parentId) {
    return reportAdmission(bb, runs, {
      thread: { id: parentId }, originPluginId, input: { text: currentContent()[0].text }, queuedMessages,
    } as unknown as MessageDispatchHookContext);
  }
  const bb = {
    pluginId: "openspec-loop",
    experimental_hooks: { async recheck(hook: string) { assert.equal(hook, "message.dispatch"); state.rechecks++; } },
    sdk: { threads: {
      async send(input: { input: typeof content }) {
        state.sends++;
        assert.deepEqual(input.input.map(({ text, type }) => ({ text, type })), currentContent());
        if (state.fail === "before") throw new Error("Connection lost before BB received the request");
        assert.equal((await admission())?.action, "wait");
        const queued = row("queue-" + state.sends);
        state.copies.push(queued);
        if (state.fail === "after") throw new Error("Lost the send acknowledgement");
        return { delivery: "queued", queuedMessage: queued };
      },
      queuedMessages: {
        async list() { return state.copies; },
        async delete({ queuedMessageId }: { queuedMessageId: string }) {
          state.copies = state.copies.filter(({ id }) => id !== queuedMessageId);
        },
      },
      events: { async list({ threadId, order, afterSeq, limit, types }: {
        threadId: string; order: string; afterSeq?: string; limit: string; types?: string[];
      }) {
        if (order === "asc") {
          const after = Number(afterSeq ?? 0);
          state.eventReads.push(after);
          await state.onEventRead?.(after);
        }
        const matching = state.events.filter((event) => (event.threadId ?? run.parentId) === threadId &&
          event.seq > Number(afterSeq ?? 0) && (!types || types.includes(event.type)));
        return (order === "desc" ? matching.reverse() : matching).slice(0, Number(limit));
      } },
    } },
  } as unknown as BbPluginApi;

  return {
    state, row, admission, content,
    reload() {
      const saved = db.serialize();
      db.close();
      db = new Database(saved);
      runs = openRuns(db);
    },
    notify(event: "queued" | "dispatched" | "cancelled", entry: ReturnType<typeof row>) {
      return recordReportQueue(runs, bb.pluginId, entry as unknown as MessageDispatchHookContext["queuedMessages"][number], event);
    },
    redeliver: () => redeliverReport(bb, runs, run.parentId, run.id, "report-id", "Checked the BB queue and events."),
    reconcile: (requestId: string, parent = run.parentId, reportId = "report-id") => reconcileReport(bb, runs, parent, run.id, reportId, requestId),
    setReport(changes: Partial<Report>) {
      const latest = runs.get(run.id)!;
      runs.save({ ...latest, reports: [{ ...latest.reports![0], ...changes }] });
    },
    workIds: () => runs.workIds(),
    report: () => runs.get(run.id)!.reports![0],
    deliver: () => deliverReports(bb, runs, runs.get(run.id)!),
    accept() {
      state.copies = [];
      state.events.push(
        { type: "client/turn/requested", seq: 9, data: { requestId: "report-request", originPluginId: "openspec-loop", input: content } },
        { type: "turn/input/accepted", seq: 10, data: { clientRequestId: "report-request" } },
      );
    },
  };
}

test("report recovery retries when the first send never reached BB", async (t) => {
  const fx = fixture(t);
  fx.state.fail = "before";
  await assert.rejects(fx.deliver(), /before BB received/);
  assert.equal(fx.report().state, "sending");
  fx.state.fail = "";
  await fx.deliver();
  assert.equal(fx.report().state, "queued");
  assert.equal(fx.report().queuedId, "queue-2");
  assert.equal((await fx.admission([fx.row("queue-2")]))?.action, "proceed");
  assert.equal((await fx.admission([fx.row("queue-2")], "openspec-loop", "unrelated-parent"))?.action, "reject");
  fx.accept();
  await fx.deliver();
  assert.equal(fx.report().state, "delivered");
  assert.equal(fx.state.sends, 2);
});

test("an unresolved report scans 2,000 events once and resumes at the cursor after reload", async (t) => {
  const fx = fixture(t);
  await fx.deliver();
  fx.state.copies = [];
  for (let seq = 1; seq <= 2000; seq++) {
    fx.state.events.push({ type: "client/turn/requested", seq, data: { requestId: "other-" + seq } });
  }
  await fx.deliver();
  assert.equal(fx.report().state, "delivery-unknown");
  assert.equal(fx.report().afterSeq, 0);
  assert.equal(fx.report().automaticScan?.afterSeq, 2000);
  assert.equal(fx.state.eventReads.length, 21);
  fx.reload();
  fx.state.eventReads.length = 0;
  await fx.deliver();
  assert.deepEqual(fx.state.eventReads, [2000]);
  assert.equal(fx.state.sends, 1);
  await assert.rejects(fx.reconcile("other-2000"), /exact request/);
  assert.equal(fx.state.eventReads[1], 0, "manual reconciliation checks the original dispatch window");
});

test("delayed acceptance and rejection use the saved matching request after reload", async (t) => {
  for (const accepted of [true, false]) {
    const fx = fixture(t);
    await fx.deliver();
    fx.state.copies = [];
    fx.state.events.push(
      { type: "client/turn/requested", seq: 1, data: { requestId: "report-request", originPluginId: "openspec-loop", input: fx.content } },
      { type: "client/turn/requested", seq: 2, data: { requestId: "unrelated" } },
    );
    await fx.deliver();
    assert.equal(fx.report().state, "queued");
    assert.deepEqual(fx.report().automaticScan?.request, { id: "report-request", seq: 1 });
    fx.reload();
    fx.state.eventReads.length = 0;
    await fx.deliver();
    assert.deepEqual(fx.state.eventReads, [2]);
    assert.equal(fx.state.sends, 1);
    if (!accepted) fx.state.copies = [fx.row("queue-1")];
    fx.state.events.push(accepted
      ? { type: "turn/input/accepted", seq: 3, data: { clientRequestId: "report-request" } }
      : { type: "client/turn/rejected", seq: 3, data: { requestId: "report-request" } });
    await fx.deliver();
    assert.deepEqual(fx.state.eventReads, [2, 2]);
    if (accepted) {
      assert.equal(fx.report().automaticScan, undefined);
      assert.equal(fx.report().acceptedRequestId, "report-request");
      assert.equal(fx.report().sequence, 1);
    } else {
      assert.deepEqual(fx.report().automaticScan?.request, { id: "report-request", seq: 1, rejected: 3 });
      assert.equal(fx.state.sends, 1);
      fx.reload();
      fx.state.copies = [];
      await fx.deliver();
      assert.equal(fx.report().queuedId, "queue-2");
      assert.equal(fx.report().automaticScan, undefined);
      assert.equal(fx.report().afterSeq, 3);
      assert.notEqual(fx.report().text, fx.content[0].text);
      fx.state.copies = [];
      fx.state.events.push({ type: "turn/input/accepted", seq: 4, data: { clientRequestId: "report-request" } });
      await fx.deliver();
      assert.deepEqual(fx.state.eventReads, [2, 2, 3, 3]);
      assert.equal(fx.report().state, "delivery-unknown");
      assert.equal(fx.state.sends, 2);
    }
  }
});

test("a re-admitted group invalidates a scan in progress and fences an abandoned group", async (t) => {
  const fx = fixture(t);
  await fx.deliver();
  const report = fx.row("queue-1");
  const first = fx.row("lead", null, [{ type: "text", text: "First group." }]);
  const replacement = { ...first, content: [{ type: "text", text: "Replacement group." }] };
  assert.equal((await fx.admission([first, report], "mixed"))?.action, "proceed");
  fx.state.copies = [];
  const request = (seq: number, requestId: string, lead: typeof first) => ({
    type: "client/turn/requested", seq, data: { requestId, senderThreadId: null, inputGroups: [lead.content, report.content] },
  });
  fx.state.events.push(request(1, "abandoned", first));
  await fx.deliver();
  assert.equal(fx.report().automaticScan?.request?.id, "abandoned");
  fx.state.onEventRead = async () => {
    fx.state.onEventRead = undefined;
    assert.equal((await fx.admission([replacement, report], "mixed"))?.action, "proceed");
    fx.state.events.push(
      { type: "turn/input/accepted", seq: 2, data: { clientRequestId: "abandoned" } },
      request(3, "actual", replacement),
    );
  };
  await fx.deliver();
  assert.equal(fx.report().state, "queued");
  assert.equal(fx.report().automaticScan?.afterSeq, 1);
  await fx.deliver();
  assert.deepEqual(fx.state.eventReads, [0, 1, 0]);
  assert.equal(fx.report().automaticScan?.request?.id, "actual");
  fx.state.events.push({ type: "turn/input/accepted", seq: 4, data: { clientRequestId: "actual" } });
  await fx.deliver();
  assert.deepEqual(fx.state.eventReads, [0, 1, 0, 3]);
  assert.equal(fx.report().acceptedRequestId, "actual");
  assert.equal(fx.state.sends, 1);
});

test("an ambiguous grouped candidate stays fenced across reload until BB supplies matching evidence", async (t) => {
  const fx = fixture(t);
  fx.state.fail = "after";
  await assert.rejects(fx.deliver(), /Lost the send acknowledgement/);
  fx.state.fail = "";
  const [selected] = fx.state.copies;
  fx.state.copies = [];
  fx.state.events.push(
    { type: "client/turn/requested", seq: 1, data: {
      requestId: "ambiguous", senderThreadId: null, inputGroups: [[{ type: "text", text: "Check status." }], fx.content],
    } },
    { type: "turn/input/accepted", seq: 2, data: { clientRequestId: "ambiguous" } },
  );
  await fx.deliver();
  assert.equal(fx.report().state, "delivery-unknown");
  assert.equal(fx.report().automaticScan?.ambiguous, true);
  fx.reload();
  await fx.deliver();
  assert.deepEqual(fx.state.eventReads, [0, 2]);
  assert.equal(fx.state.sends, 1);
  assert.equal(fx.report().acceptedRequestId, undefined);
  assert.equal(fx.notify("queued", selected).length, 1);
  assert.equal(fx.report().queuedId, "queue-1");
  await fx.deliver();
  assert.deepEqual(fx.state.eventReads, [0, 2, 2]);
  assert.equal(fx.report().state, "delivery-unknown");
  assert.equal(fx.state.sends, 1);
});

test("a late BB dispatch event rechecks a legacy grouped candidate", async (t) => {
  const fx = fixture(t);
  await fx.deliver();
  const lead = fx.row("human", null, [{ type: "text", text: "Check status." }]);
  fx.setReport({ dispatchGroup: { leadId: lead.id, index: 1 } });
  fx.state.copies = [];
  fx.state.events.push(
    { type: "client/turn/requested", seq: 1, data: {
      requestId: "legacy-group", senderThreadId: null, inputGroups: [lead.content, fx.content],
    } },
    { type: "turn/input/accepted", seq: 2, data: { clientRequestId: "legacy-group" } },
  );
  await fx.deliver();
  assert.equal(fx.report().state, "delivery-unknown");
  fx.reload();
  await fx.deliver();
  assert.deepEqual(fx.state.eventReads, [0, 2]);
  assert.equal(fx.notify("dispatched", lead).length, 1);
  await fx.deliver();
  assert.deepEqual(fx.state.eventReads, [0, 2, 0]);
  assert.equal(fx.report().acceptedRequestId, "legacy-group");
  assert.equal(fx.state.sends, 1);
});

test("a mixed-origin group's accepted request delivers the exact report after reload without a live event", async (t) => {
  for (const firstOrigin of [null, "another-plugin"]) {
    const fx = fixture(t);
    await fx.deliver();
    const first = { ...fx.row("first", firstOrigin), content: [{ type: "text", text: "Check the current change." }] };
    const rows = [first, fx.row("queue-1")];
    const separator = { type: "text", text: "\n\n" };
    const request = (seq: number, requestId: string, inputGroups = [first.content, fx.content], origin = firstOrigin) => ({
      type: "client/turn/requested", seq, data: {
        requestId, ...(origin ? { originPluginId: origin } : {}), senderThreadId: null,
        input: [...inputGroups[0], separator, ...inputGroups[1]], inputGroups,
      },
    });
    // A previous exact-looking request cannot be this queued row's dispatch.
    fx.state.events.push(request(2, "old"), { type: "turn/input/accepted", seq: 3, data: { clientRequestId: "old" } });
    assert.equal((await fx.admission(rows, "mixed"))?.action, "proceed");
    fx.state.copies = [];
    fx.state.events.push(
      request(4, "changed", [[{ type: "text", text: "Different lead text." }], fx.content]),
      { type: "turn/input/accepted", seq: 5, data: { clientRequestId: "changed" } },
      request(6, "wrong-origin", [first.content, fx.content], "openspec-loop"),
      { type: "turn/input/accepted", seq: 7, data: { clientRequestId: "wrong-origin" } },
      request(8, "reordered", [fx.content, first.content], "openspec-loop"),
      { type: "turn/input/accepted", seq: 9, data: { clientRequestId: "reordered" } },
    );
    fx.reload();
    await fx.deliver();
    assert.equal(fx.report().state, "delivery-unknown");
    await assert.rejects(fx.redeliver(), /original report delivery/);
    const resolvedMention = { type: "text", text: "Resolved plugin mention.", visibility: "agent-only" as const };
    fx.state.events.push(request(10, "group", [first.content, [...fx.content, resolvedMention]]));
    assert.equal((await fx.admission(rows, "mixed"))?.action, "proceed");
    await fx.deliver();
    assert.equal(fx.report().state, "queued");
    assert.equal(fx.state.sends, 1);
    fx.state.events.push({ type: "turn/input/accepted", seq: 11, data: { clientRequestId: "group" } });
    await fx.deliver();
    await fx.deliver();
    assert.equal(fx.report().state, "delivered");
    assert.equal(fx.report().sequence, 10);
    assert.equal((await fx.admission(rows, "mixed"))?.action, "wait");
    assert.equal(fx.state.sends, 1);
  }
});

test("a rejected grouped report is retried once after reload and an old BB retry cannot deliver its replacement", async (t) => {
  const fx = fixture(t);
  await fx.deliver();
  const original = fx.row("queue-1");
  const lead = { ...fx.row("human", null), content: [{ type: "text", text: "Review complete." }] };
  assert.equal((await fx.admission([{ ...lead, payload: { kind: "retry" } }, original], "mixed"))?.action, "wait");
  assert.equal((await fx.admission([lead, original], "mixed"))?.action, "proceed");
  const data = { inputGroups: [lead.content, original.content], senderThreadId: null };
  fx.state.copies = [];
  fx.state.events.push(
    { type: "client/turn/requested", seq: 4, data: { ...data, requestId: "original" } },
    { type: "client/turn/rejected", seq: 5, data: { requestId: "original" } },
    { type: "client/turn/requested", seq: 6, data: {
      ...data, requestId: "retry", retryOfRequestId: "original",
      inputGroups: data.inputGroups.map((group) => group.map((part) => ({ ...part, visibility: "agent-only" }))),
    } },
    { type: "turn/input/accepted", seq: 7, data: { clientRequestId: "retry" } },
    { type: "client/turn/requested", seq: 8, data: { ...data, requestId: "replay" } },
    { type: "turn/input/accepted", seq: 9, data: { clientRequestId: "replay" } },
  );
  fx.reload();
  await fx.deliver();
  await fx.deliver();
  assert.equal(fx.report().state, "queued");
  assert.equal(fx.report().queuedId, "queue-2");
  assert.notEqual(fx.report().text, original.content[0].text);
  assert.equal(fx.state.sends, 2);
  assert.equal((await fx.admission([original]))?.action, "reject");

  const replacement = fx.row("queue-2");
  assert.equal((await fx.admission([replacement, lead], "mixed"))?.action, "proceed");
  fx.state.copies = [];
  fx.state.events.push(
    { type: "client/turn/requested", seq: 10, data: {
      requestId: "replacement", originPluginId: "openspec-loop", senderThreadId: null, inputGroups: [replacement.content, lead.content],
    } },
    { type: "turn/input/accepted", seq: 11, data: { clientRequestId: "replacement" } },
  );
  fx.reload();
  await fx.deliver();
  assert.equal(fx.report().state, "delivered");
  assert.equal(fx.report().sequence, 10);
  assert.equal(fx.state.sends, 2);
});

test("known cancellation and missing queue evidence require explicit checked redelivery", async (t) => {
  for (const cancelled of [true, false]) {
    const fx = fixture(t);
    await fx.deliver();
    const original = fx.row("queue-1");
    assert.deepEqual(fx.notify("cancelled", fx.row("unrelated")), []);
    await assert.rejects(fx.redeliver(), /not awaiting/);
    fx.state.copies = [];
    if (cancelled) assert.equal(fx.notify("cancelled", original).length, 1);
    await fx.deliver();
    assert.equal(fx.report().state, cancelled ? "cancelled" : "delivery-unknown");
    assert.equal(fx.workIds().length, cancelled ? 0 : 1);
    assert.equal(fx.state.sends, 1);
    if (!cancelled) {
      fx.state.copies = [original];
      await assert.rejects(fx.redeliver(), /original report delivery/);
      fx.state.copies = [];
    }
    await fx.redeliver();
    assert.equal(fx.report().state, "pending");
    assert.equal(fx.report().id, "report-id");
    assert.match(fx.report().text, /Archive confirmed/);
    assert.notEqual(fx.report().text, original.content[0].text);
    assert.equal((await fx.admission([original]))?.action, "reject");
    await fx.deliver();
    assert.equal(fx.state.sends, 2);
    assert.equal(fx.report().queuedId, "queue-2");
  }
});

test("group recovery matches BB-resolved attachments and mentions while retaining their identities", async (t) => {
  for (const accepted of [true, false]) {
    const fx = fixture(t);
    await fx.deliver();
    const references = {
      type: "text", text: "@notes", mentions: [{ start: 0, end: 6, resource: {
        kind: "plugin", pluginId: "notes", itemId: "item-a", label: "notes",
      } }],
    };
    const file = { type: "localFile", path: "/work/results.txt", name: "results.txt", mimeType: "text/plain" };
    const image = { type: "localImage", path: "upload-1795578444156-a12b34.png", name: "upload.png", mimeType: "image/png", sizeBytes: 1024 };
    const lead = fx.row("human", null, [references, { ...file, hostId: "host" }, { ...image, sourceProjectId: "source" }]);
    const report = fx.row("queue-1");
    assert.equal((await fx.admission([lead, report], "mixed"))?.action, "proceed");
    fx.state.copies = [];
    const mentionContext = { type: "text", text: "Context for @notes (resolved by plugin \"notes\"):\n\nNotes.", visibility: "agent-only" };
    const request = (seq: number, requestId: string, leadInput: object[]) => ({
      type: "client/turn/requested", seq, data: { requestId, senderThreadId: null, inputGroups: [leadInput, [...report.content, mentionContext]] },
    });
    fx.state.events.push(
      request(2, "wrong-file", [references, { ...file, path: "/work/other.txt" }, image]),
      { type: "turn/input/accepted", seq: 3, data: { clientRequestId: "wrong-file" } },
      request(4, "wrong-mention", [{ ...references, mentions: [{ ...references.mentions[0],
        resource: { ...references.mentions[0].resource, itemId: "item-b" } }] }, file, image]),
      { type: "turn/input/accepted", seq: 5, data: { clientRequestId: "wrong-mention" } },
    );
    fx.reload();
    await fx.deliver();
    assert.equal(fx.report().state, "delivery-unknown");
    fx.state.events.push(
      request(6, "actual", [references, file, image]),
      accepted ? { type: "turn/input/accepted", seq: 7, data: { clientRequestId: "actual" } }
        : { type: "client/turn/rejected", seq: 7, data: { requestId: "actual" } },
    );
    await fx.deliver();
    if (accepted) {
      assert.equal(fx.report().state, "delivered");
      assert.equal(fx.report().acceptedRequestId, "actual");
      assert.equal(fx.state.sends, 1);
    } else {
      assert.equal(fx.report().queuedId, "queue-2");
      assert.equal(fx.state.sends, 2);
    }
  }
});

test("the parent can settle a legacy grouped report against the exact accepted request without resending", async (t) => {
  const fx = fixture(t);
  const group = [[{ type: "text", text: "Parent follow-up." }], fx.content];
  const request = (seq: number, requestId: string, inputGroups = group, threadId = "parent") => ({
    type: "client/turn/requested", seq, threadId, data: { requestId, senderThreadId: null, inputGroups },
  });
  const accepted = (seq: number, clientRequestId: string, threadId = "parent") => ({
    type: "turn/input/accepted", seq, threadId, data: { clientRequestId },
  });
  fx.state.events.push(request(1, "before-send"), accepted(2, "before-send"));
  await fx.deliver();
  fx.setReport({ dispatchGroup: { leadId: "human", index: 1 } });
  fx.state.copies = [];
  fx.state.events.push(
    request(3, "other-thread", group, "unrelated"), accepted(4, "other-thread", "unrelated"),
    request(5, "rejected"), { type: "client/turn/rejected", seq: 6, data: { requestId: "rejected" } },
    request(7, "wrong-position", [...group].reverse()), accepted(8, "wrong-position"),
    request(9, "duplicate-report", [fx.content, fx.content]), accepted(10, "duplicate-report"),
    request(11, "agent-only", [group[0], fx.content.map((part) => ({ ...part, visibility: "agent-only" }))]), accepted(12, "agent-only"),
    request(13, "different-text", [group[0], [{ ...fx.content[0], text: fx.content[0].text + " quoted" }]]), accepted(14, "different-text"),
    { ...request(15, "native-retry"), data: { ...request(15, "native-retry").data, retryOfRequestId: "rejected" } }, accepted(16, "native-retry"),
    request(17, "exact", [...group].reverse()),
  );
  fx.reload();
  await fx.deliver();
  assert.equal(fx.report().state, "delivery-unknown");
  await assert.rejects(fx.redeliver(), /original report delivery/);
  for (const id of ["before-send", "other-thread", "rejected", "duplicate-report", "agent-only", "different-text", "native-retry", "exact"]) {
    await assert.rejects(fx.reconcile(id), /exact request/);
  }
  await assert.rejects(fx.reconcile("exact", "unrelated"), /does not belong/);
  await assert.rejects(fx.reconcile("exact", "parent", "different-report"), /not awaiting/);
  fx.state.events.push(accepted(18, "exact"));
  fx.state.copies = [fx.row("queue-1", "openspec-loop", [{ type: "text", text: "Edited in the queue." }])];
  await assert.rejects(fx.reconcile("exact"), /queued copy/);
  fx.state.copies = [];
  await fx.reconcile("exact");
  await fx.reconcile("exact");
  await assert.rejects(fx.reconcile("rejected"), /not awaiting/);
  assert.equal(fx.report().state, "delivered");
  assert.equal(fx.report().acceptedRequestId, "exact");
  assert.equal(fx.report().sequence, 17);
  assert.equal(fx.workIds().length, 0);
  assert.equal(fx.state.sends, 1);
});

test("manual reconciliation handles Send Now after regrouping or separating a report", async (t) => {
  for (const grouped of [true, false]) {
    const fx = fixture(t);
    await fx.deliver();
    const report = fx.row("queue-1");
    const priorLead = fx.row("old-lead", null, [{ type: "text", text: "Earlier queue group." }]);
    assert.equal((await fx.admission([priorLead, report], "mixed"))?.action, "proceed");
    assert.equal(fx.report().dispatchGroup?.index, 1);
    fx.state.copies = [];

    const request = (seq: number, requestId: string, blocks: typeof report.content[]) => ({
      type: "client/turn/requested", seq, data: {
        requestId, senderThreadId: null, originPluginId: "openspec-loop", input: blocks.flat(),
        ...(grouped ? { inputGroups: blocks } : {}),
      },
    });
    const accept = (seq: number, clientRequestId: string) => ({
      type: "turn/input/accepted", seq, data: { clientRequestId },
    });
    const replacementTail = [{ type: "text", text: "Different queue group." }];
    const blocks = grouped ? [report.content, replacementTail] : [report.content];
    fx.state.events.push(
      request(1, "duplicate", [report.content, report.content]), accept(2, "duplicate"),
      request(3, "hidden-only", [report.content.map((part) => ({ ...part, visibility: "agent-only" }))]), accept(4, "hidden-only"),
      request(5, "send-now", blocks), accept(6, "unrelated-request"),
    );
    fx.reload();
    if (grouped) {
      await fx.deliver();
      assert.equal(fx.report().state, "delivery-unknown");
    }
    for (const id of ["duplicate", "hidden-only", "send-now"]) {
      await assert.rejects(fx.reconcile(id), /exact request/);
    }
    fx.state.events.push(accept(7, "send-now"));
    fx.state.copies = [fx.row("remaining-copy")];
    await assert.rejects(fx.reconcile("send-now"), /queued copy/);
    fx.state.copies = [];
    await fx.reconcile("send-now");
    assert.equal(fx.report().state, "delivered");
    assert.equal(fx.report().acceptedRequestId, "send-now");
    assert.equal(fx.report().sequence, 5);
    assert.equal(fx.state.sends, 1);
  }
});

test("the parent can reconcile an accepted group after losing the queue acknowledgement", async (t) => {
  for (const pollBeforeManual of [false, true]) {
    const fx = fixture(t);
    const lead = [{ type: "text", text: "The owner sent a follow-up." }];
    const groups = [lead, fx.content];
    const request = (seq: number, requestId: string, inputGroups = groups) => ({
      type: "client/turn/requested", seq, data: { requestId, senderThreadId: null, inputGroups },
    });
    const accept = (seq: number, clientRequestId: string) => ({
      type: "turn/input/accepted", seq, data: { clientRequestId },
    });
    fx.state.events.push(request(1, "before-send"), accept(2, "before-send"));
    fx.state.fail = "after";
    await assert.rejects(fx.deliver(), /Lost the send acknowledgement/);
    fx.state.fail = "";
    fx.state.copies = [];
    fx.state.events.push(
      request(3, "rejected"), { type: "client/turn/rejected", seq: 4, data: { requestId: "rejected" } }, accept(5, "rejected"),
      request(6, "ambiguous", [fx.content, fx.content]), accept(7, "ambiguous"),
      request(8, "exact"), accept(9, "exact"),
    );
    if (pollBeforeManual) await fx.deliver();
    fx.reload();
    assert.equal(fx.report().state, pollBeforeManual ? "delivery-unknown" : "sending");
    assert.equal(fx.report().queuedId, undefined);
    assert.equal(fx.report().afterSeq, 2);
    for (const id of ["before-send", "rejected", "ambiguous"]) {
      await assert.rejects(fx.reconcile(id), /exact request/);
    }
    await assert.rejects(fx.reconcile("exact", "another-parent"), /does not belong/);

    fx.state.onEventRead = async () => { fx.state.copies = [fx.row("late-copy")]; };
    await assert.rejects(fx.reconcile("exact"), /queued copy/);
    fx.state.onEventRead = undefined;
    fx.state.copies = [fx.row("unrelated", null)];
    await fx.reconcile("exact");
    await fx.reconcile("exact");
    assert.equal(fx.report().acceptedRequestId, "exact");
    assert.equal(fx.report().sequence, 8);
    assert.equal(fx.report().state, "delivered");
    assert.equal(fx.state.sends, 1);
    assert.equal(fx.workIds().length, 0);
  }
});

test("manual report reconciliation cannot settle a newer delivery attempt", async (t) => {
  const fx = fixture(t);
  fx.state.fail = "after";
  await assert.rejects(fx.deliver(), /Lost the send acknowledgement/);
  fx.state.copies = [];
  fx.state.events.push(
    { type: "client/turn/requested", seq: 1, data: {
      requestId: "old-send", senderThreadId: null, inputGroups: [[{ type: "text", text: "Check status." }], fx.content],
    } },
    { type: "turn/input/accepted", seq: 2, data: { clientRequestId: "old-send" } },
  );
  fx.state.onEventRead = async () => { fx.setReport({ text: "[openspec-loop report replacement]\n\nUpdated report", afterSeq: 2 }); };
  await assert.rejects(fx.reconcile("old-send"), /reconciliation is stale/);
  assert.equal(fx.report().state, "sending");
  assert.equal(fx.report().acceptedRequestId, undefined);
  assert.match(fx.report().text, /Updated report/);
});

test("group recovery removes BB's attachment-only sender blocks while preserving genuine text", async (t) => {
  for (const receiptAge of ["current", "legacy-canonical", "legacy-raw"] as const) {
    const fx = fixture(t);
    await fx.deliver();
    const sender = "thr_sender";
    const envelope = `[bb message from thread:${sender}]`;
    const prefix = envelope + "\n\n";
    const senderOnly = { type: "text", text: envelope, mentions: [] };
    const genuineEmpty = { ...senderOnly, text: "" };
    const file = { type: "localFile", path: "/work/results.txt", name: "results.txt" };
    const image = { type: "localImage", path: "/work/screenshot.png" };
    const queuedFile = receiptAge === "legacy-raw" ? file : { ...file, hostId: "host" };
    const notes = { type: "text", text: receiptAge === "current" ? "@notes \n" : "@notes", mentions: [
      { start: 0, end: 6, resource: { kind: "plugin", pluginId: "notes", itemId: "item-a", label: "notes" } },
    ] };
    const report = fx.row("queue-1", "openspec-loop", [{ ...fx.content[0], mentions: [] }], sender);
    const rows = [
      fx.row("lead", "another-plugin", [queuedFile], sender),
      fx.row("with-empty-text", null, [genuineEmpty, image], sender),
      fx.row("mention", null, [notes], sender),
      report,
      fx.row("attachment-tail", null, [image], sender),
    ];
    assert.equal((await fx.admission(rows, "mixed"))?.action, "proceed");
    const receipt = fx.report().dispatchGroup!;
    assert.deepEqual(receipt.attachmentOnlyGroups, [0, 4]);
    if (receiptAge !== "current") {
      fx.setReport({ dispatchGroup: {
        ...receipt, attachmentOnlyGroups: undefined, canonical: receiptAge === "legacy-raw" ? undefined : true,
      } });
    }

    const groups = [
      [senderOnly, file],
      [senderOnly, image],
      [{ ...notes, text: prefix + notes.text.trimEnd() }],
      [{ ...report.content[0], text: prefix + fx.content[0].text }],
      [senderOnly, image, { type: "text", text: "Resolved mention context.", mentions: [], visibility: "agent-only" }],
    ];
    const request = (seq: number, requestId: string, inputGroups: object[][]) => ({
      type: "client/turn/requested", seq, data: { requestId, originPluginId: "another-plugin", senderThreadId: sender, inputGroups },
    });
    const accept = (seq: number, requestId: string) => ({
      type: "turn/input/accepted", seq, data: { clientRequestId: requestId },
    });
    fx.state.copies = [];
    fx.state.events.push(
      request(2, "changed-file", [[senderOnly, { ...file, path: "/work/different.txt" }], ...groups.slice(1)]), accept(3, "changed-file"),
      request(4, "changed-text", [groups[0], [{ ...senderOnly, text: prefix + "genuine text" }, image], ...groups.slice(2)]), accept(5, "changed-text"),
      request(6, "changed-envelope", [[{ ...senderOnly, text: prefix + "real content" }, file], ...groups.slice(1)]), accept(7, "changed-envelope"),
    );
    fx.reload();
    await fx.deliver();
    assert.equal(fx.report().state, "delivery-unknown");
    fx.state.events.push(request(8, "exact", groups));
    if (receiptAge === "legacy-raw") {
      fx.state.events.push({ type: "client/turn/rejected", seq: 9, data: { requestId: "exact" } });
      await fx.deliver();
      assert.equal(fx.report().queuedId, "queue-2");
      assert.equal(fx.state.sends, 2);
    } else {
      fx.state.events.push(accept(9, "exact"));
      await fx.deliver();
      assert.equal(fx.report().state, "delivered");
      assert.equal(fx.report().acceptedRequestId, "exact");
      assert.equal(fx.state.sends, 1);
    }
  }
});

test("report recovery reuses queued and delivered copies after a lost acknowledgement", async (t) => {
  const fx = fixture(t);
  fx.state.fail = "after";
  await assert.rejects(fx.deliver(), /Lost the send acknowledgement/);
  assert.equal(fx.report().state, "sending");
  assert.equal((await fx.admission([fx.row("queue-1")]))?.action, "wait");
  fx.state.copies.push(fx.row("competing-copy"));
  await fx.deliver();
  assert.equal(fx.report().state, "queued");
  assert.equal(fx.report().queuedId, "queue-1");
  assert.deepEqual(fx.state.copies.map(({ id }) => id), ["queue-1"]);
  assert.equal((await fx.admission([fx.row("queue-1")]))?.action, "proceed");
  assert.equal((await fx.admission([fx.row("competing-copy")]))?.action, "reject");
  await fx.deliver();
  assert.equal(fx.state.sends, 1);
  assert.ok(fx.state.rechecks > 0);
  fx.state.copies = [fx.row("competing-copy")];
  await fx.deliver();
  assert.equal(fx.report().queuedId, "queue-1", "BB can hide the selected row while it is claimed");
  assert.equal(fx.state.sends, 1);
  fx.accept();
  for (let seq = 11; seq < 130; seq++) {
    fx.state.events.push({ type: "client/turn/requested", seq, data: { requestId: "unrelated-" + seq } });
  }
  await fx.deliver();
  assert.equal(fx.report().state, "delivered");
  assert.equal((await fx.admission([fx.row("queue-1")]))?.action, "reject");
  assert.equal(fx.state.sends, 1);
});
