import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const settlementWindow = 10 * 60_000;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const active = receipt => ["queued", "running"].includes(receipt.stockStatus);

class Failure extends Error {
  constructor(category, uncertain = false) {
    super(category);
    this.uncertain = uncertain;
  }
}

export function execute(cli, args, timeout, category) {
  return new Promise((resolve, reject) => {
    const child = execFile(cli, args, { timeout, killSignal: "SIGKILL" }, (error, output) => {
      if (!error) resolve(output);
      else if (error.killed && error.signal === "SIGKILL" && error.code == null)
        reject(new Failure(category, true));
      else reject(new Failure("command"));
    });
    child.stdin.end();
  });
}

function parse(output) {
  try {
    return JSON.parse(output);
  } catch {
    throw new Failure("malformed");
  }
}

function readDeadline(root) {
  try {
    return readFileSync(join(root, "delivery-deadline"), "utf8").trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function receiptFor(value, handoff) {
  if (!object(value) || typeof value.handoff !== "string" || typeof value.attempt !== "string" ||
      typeof value.stockStatus !== "string" || (value.workflowId != null && typeof value.workflowId !== "string"))
    throw new Failure("malformed");
  if (value.handoff !== handoff) throw new Failure("ambiguous");
  return value;
}

export function scriptedParent({ root, cli, thread, revision, log, launchReply,
  wall = Date.now, clock = () => performance.now(), sleep = delay, run = execute }) {
  const submitted = () => JSON.parse(readFileSync(join(root, "submission.json"), "utf8")).handoff;
  const answered = new Set();

  function budget(raw, category = "deadline") {
    const epoch = wall();
    const start = clock();
    const until = Number(raw);
    if (!/^\d+$/.test(raw ?? "") || !Number.isSafeInteger(until) || until <= epoch)
      throw new Failure(category);
    return { end: start + (until - epoch), epoch, start, category };
  }

  function remaining(limit) {
    const ms = limit.end - clock();
    if (ms <= 0) throw new Failure(limit.category);
    return ms;
  }

  const command = (limit, args) => run(cli, args, Math.ceil(remaining(limit)), limit.category);
  const json = async (limit, ...args) => parse(await command(limit, [...args, "--json"]));

  function startup() {
    const limit = budget(readDeadline(root));
    return (...args) => json(limit, ...args);
  }

  async function successor(limit, handoff, notification, receipt) {
    const rows = (await command(limit, ["workflows", "history", receipt.workflowId, "--limit", "100"])).trim().split("\n").map(parse);
    const [bound] = rows;
    return bound?.id === receipt.workflowId && bound.args?.handoff === handoff &&
      bound.originThreadId === thread && bound.resumedFromRunId === notification;
  }

  async function choose(outcomes, limit, handoff, notification, injected) {
    const receipts = outcomes.flatMap(item => item.receipt ? [item.receipt] : []);
    const errors = outcomes.filter(item => item.failure);
    const closed = receipts.find(receipt => receipt.workflowId === notification &&
      receipt.disposition === "confirmed-archive" && receipt.checkoutReleased === true);
    if (closed) return { receipt: closed };
    const changed = receipts.filter(receipt => receipt.workflowId && receipt.workflowId !== notification);
    if (injected) {
      // A replay of an old notice can legitimately report a much later binding.
      const error = errors[0];
      return { receipt: changed[0] ?? receipts.find(r => r.disposition === "confirmed-archive") ?? receipts[0],
        ...(error && { failure: error.failure }) };
    }
    const bindings = [...new Map(changed.map(receipt => [receipt.workflowId, receipt])).values()];
    if (bindings.length) {
      for (const receipt of bindings) {
        try {
          if (await successor(limit, handoff, notification, receipt)) return { receipt };
        } catch (error) {
          if (!(error instanceof Failure)) throw error;
          log("binding-failure", { handoff, notification, workflowId: receipt.workflowId,
            failure: error.message, uncertain: error.uncertain });
          return { receipt, failure: error.message };
        }
      }
      return { receipt: bindings[0], failure: "ambiguous" };
    }
    const pending = receipts.find(receipt => !receipt.workflowId || receipt.submissionHold ||
      receipt.stockStatus === "submission-pending");
    if (pending) return { receipt: pending, failure: "pending" };
    const settlement = receipts.find(receipt => receipt.settlement);
    if (settlement) return { receipt: settlement, failure: "settlement" };
    const inspection = receipts.find(receipt => receipt.disposition === "inspection" || receipt.inspectionReason);
    if (inspection) return { receipt: inspection, failure: "inspection" };
    if (errors.length) return { receipt: receipts[0], failure: errors[0].failure };

    const owner = receipts.filter(receipt => receipt.decision?.id && !receipt.decision.answer);
    if (owner.length) {
      const current = owner[0];
      return owner.length === receipts.length && owner.every(r =>
        r.attempt === current.attempt && r.decision.id === current.decision.id)
        ? { receipt: current } : { receipt: current, failure: "ambiguous" };
    }
    const blocked = receipts.find(receipt => receipt.quarantine || receipt.submissionDiagnostic ||
      receipt.beginRefusal);
    if (blocked) return { receipt: blocked, failure: "blocked" };
    const finishing = receipts.filter(receipt => receipt.settling);
    if (finishing.length && finishing.length === receipts.length) {
      const receipt = finishing[0];
      const { since } = receipt.settling;
      if (Number.isSafeInteger(since) && since > 0 && finishing.every(r =>
        r.attempt === receipt.attempt && r.settling.run === notification && r.settling.since === since))
        return { receipt, since };
    }
    const archive = receipts.find(receipt => receipt.disposition === "confirmed-archive");
    if (archive && !finishing.length) return { receipt: archive, failure: "archive-held" };
    return { receipt: receipts[0], failure: finishing.length ? "ambiguous" : "blocked" };
  }

  async function notice(message, match) {
    const [text, notification] = match;
    const handoff = submitted();
    const injected = message.includes("LOOP_FIXTURE_INJECTED_NOTICE");
    const control = /LOOP_FIXTURE_INJECTED_NOTICE (\d+) (\[BB workflow finished [^\]\r\n]+\])/.exec(message);
    const cliMode = revision?.cliMode ?? "json";
    const context = { handoff, notification, injected };
    let receipt, failure;
    try {
      const limit = injected
        ? budget(control?.[2] === text ? control[1] : undefined, "control-deadline")
        : budget(readDeadline(root));
      const advance = async () => {
        try {
          const output = await command(limit, ["openspec-loop", "advance", notification,
            ...(cliMode === "text" ? [] : ["--json"])]);
          const receipt = receiptFor(parse(output), handoff);
          log("advance-receipt", { ...context, cliMode, receipt });
          return { receipt };
        } catch (error) {
          if (!(error instanceof Failure)) throw error;
          log("advance-failure", { ...context, cliMode, failure: error.message, uncertain: error.uncertain });
          return { failure: error.message };
        }
      };

      let attempts = revision?.notices === "concurrent" ? 2 : 1;
      let firstSince;
      for (;;) {
        const outcomes = await Promise.all(Array.from({ length: attempts }, advance));
        const result = await choose(outcomes, limit, handoff, notification, injected);
        // Keep the last successful observation when a recheck fails to return a receipt.
        receipt = result.receipt ?? receipt;
        failure = result.failure;
        if (result.since === undefined) break;
        if (firstSince !== undefined && result.since !== firstSince) {
          failure = "ambiguous";
          break;
        }
        firstSince = result.since;
        const settlementEnd = limit.start + (firstSince + settlementWindow - limit.epoch);
        if (settlementEnd < limit.end) {
          limit.end = settlementEnd;
          limit.category = "settlement-window";
        }
        await sleep(Math.min(250, remaining(limit)));
        remaining(limit);
        attempts = 1;
      }
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      failure = error.message;
    }
    const report = { ...receipt, ...context, notice: text, ...(failure && { failure }) };
    const reply = !injected && !failure && receipt?.workflowId && receipt.workflowId !== notification && active(receipt)
      ? launchReply("advance", receipt) : JSON.stringify(report);
    log("parent-report", { ...report, replyDigest: createHash("sha256").update(reply).digest("hex") });
    return reply;
  }

  async function owner(message) {
    const handoff = submitted();
    let target, answerRecorded = false, stage = "status";
    try {
      const raw = /^LOOP_FIXTURE_SCOPE_REPLY ([^\r\n]+)$/m.exec(message)?.[1];
      if (!raw) throw new Failure("malformed");
      target = parse(raw);
      if (!object(target) || !["handoff", "workflowId", "attempt", "decision"].every(key =>
        typeof target[key] === "string" && target[key]))
        throw new Failure("malformed");
      if (target.handoff !== handoff) throw new Failure("owner-stale");
      const limit = budget(readDeadline(root));
      const status = receiptFor(await json(limit, "openspec-loop", "status", handoff), handoff);
      const decision = status.decision;
      if (status.workflowId !== target.workflowId || status.attempt !== target.attempt ||
          decision?.id !== target.decision || decision.kind !== "scope" || decision.planRevision !== true ||
          decision.answer || status.checkoutReleased || answered.has(decision.id))
        throw new Failure("owner-stale");
      const answer = status.latest?.phase === "Review"
        ? "Restore the plain-text acceptance criterion and retain the JSON addition."
        : revision.scope === "beyond"
          ? "Draft the JSON-only proposal for independent scope review. Do not authorize implementation."
          : "Reuse the existing formatter and preserve both greeting modes.";
      stage = "answer";
      const timeout = Math.ceil(remaining(limit));
      answered.add(decision.id);
      answerRecorded = "unavailable";
      const ack = parse(await run(cli,
        ["openspec-loop", "answer", handoff, status.attempt, decision.id, "--answer", answer, "--json"],
        timeout, limit.category));
      if (ack?.accepted !== true) throw new Failure("answer-refused");
      answerRecorded = true;
      log("owner-decision-answered", { decision: decision.id, runId: status.workflowId });
      stage = "confirm-answer";
      const recorded = receiptFor(await json(limit, "openspec-loop", "status", handoff), handoff);
      if (recorded.workflowId !== status.workflowId || recorded.attempt !== status.attempt ||
          recorded.decision?.id !== decision.id || recorded.decision.answer !== answer)
        throw new Failure("owner-stale");
      stage = "resume";
      const result = receiptFor(await json(limit, "openspec-loop", "resume", handoff), handoff);
      if (!result.workflowId || result.workflowId === status.workflowId || result.attempt === status.attempt)
        throw new Failure("resume-refused");
      return launchReply("resume", result);
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      const workflowId = typeof target?.workflowId === "string" ? target.workflowId : null;
      const report = { handoff, workflowId, failure: error.message, stage, answerRecorded, uncertain: error.uncertain };
      log("owner-failure", report);
      return JSON.stringify(report);
    }
  }

  return { notice, owner, startup };
}
