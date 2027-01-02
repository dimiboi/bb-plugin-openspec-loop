import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const settlementWindow = 10 * 60_000;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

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
      !object(value.execution) || typeof value.execution.state !== "string" ||
      typeof value.runId !== "string" || value.execution.runId !== value.runId)
    throw new Failure("malformed");
  if (value.handoff !== handoff) throw new Failure("ambiguous");
  return value;
}

export function admission(submissions, log) {
  const winners = submissions.filter(value => Object.hasOwn(value, "previewDirective"));
  for (const { handoff, runId, attempt, previewDirective } of submissions)
    log("start-receipt", { handoff, runId, attempt, previewDirective });
  const launch = winners[0];
  if (winners.length !== 1 || launch.previewDirective !== `::openspec-loop-preview{handoff="${launch.handoff}"}` ||
      !launch.runId || !launch.execution || submissions.some(v => v.submit || v.handoff !== launch.handoff ||
        v.runId !== launch.runId || v.attempt !== launch.attempt))
    throw Error("Expected one delivery directive and one shared Review reservation.");
  const { runId, phase, execution, previewDirective } = launch;
  const progress = execution.workerId
    ? (execution.active ? "Expect a BB completion notice." : "Check the BB completion notice.")
      + ` The owning parent uses bb openspec-loop advance ${runId} --json after completion.`
    : `Checkout held. ${execution.diagnostic ?? execution.completion?.error ?? "Inspect exact owner status."}`;
  const report = execution.continuePhases && execution.workerId
    ? `${runId} is ${execution.state} (${phase}). Loop continues eligible phases. Expect a completion notice for exceptions or closeout.`
    : `${runId} is ${execution.state} (${phase}). ${progress}`;
  return { launch, reply: report + "\n\n" + previewDirective };
}

export function scriptedParent({ root, cli, thread, revision, log, composer,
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
    const found = receiptFor(await json(limit, "openspec-loop", "status", receipt.runId), handoff);
    const bound = found.execution;
    return found.runId === receipt.runId && found.attempt === receipt.attempt &&
      bound.handoffId === handoff && bound.ownerThreadId === thread && bound.predecessor === notification &&
      bound.attempt === receipt.attempt && bound.callId === receipt.execution.callId;
  }

  async function choose(outcomes, limit, handoff, notification, injected) {
    const receipts = outcomes.flatMap(item => item.receipt ? [item.receipt] : []);
    const errors = outcomes.filter(item => item.failure);
    const closed = receipts.find(receipt => receipt.runId === notification &&
      receipt.disposition === "confirmed-archive" && receipt.checkoutReleased === true);
    if (closed) return { receipt: closed };
    const changed = receipts.filter(receipt => receipt.runId && receipt.runId !== notification);
    if (injected) {
      // A replay of an old notice can legitimately report a much later binding.
      const error = errors[0];
      return { receipt: changed[0] ?? receipts.find(r => r.disposition === "confirmed-archive") ?? receipts[0],
        ...(error && { failure: error.failure }) };
    }
    const bindings = [...new Map(changed.map(receipt => [receipt.runId, receipt])).values()];
    if (bindings.length) {
      for (const receipt of bindings) {
        try {
          if (await successor(limit, handoff, notification, receipt)) return { receipt };
        } catch (error) {
          if (!(error instanceof Failure)) throw error;
          log("binding-failure", { handoff, notification, runId: receipt.runId,
            failure: error.message, uncertain: error.uncertain });
          return { receipt, failure: error.message };
        }
      }
      return { receipt: bindings[0], failure: "ambiguous" };
    }
    const pending = receipts.find(receipt => ["reserved", "dispatching", "held"].includes(receipt.execution?.state));
    if (pending) return { receipt: pending, failure: "pending" };
    const settlement = receipts.find(receipt => receipt.settlement);
    if (settlement) return { receipt: settlement, failure: "settlement" };
    const inspection = receipts.find(receipt => receipt.disposition === "inspection" || receipt.inspectionReason);
    if (inspection) return { receipt: inspection, failure: "inspection" };
    if (errors.length) return { receipt: receipts[0], failure: errors[0].failure };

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
    const owner = receipts.filter(receipt => receipt.decision?.id && !receipt.decision.answer);
    if (owner.length && !finishing.length) {
      const current = owner[0];
      return owner.length === receipts.length && owner.every(r =>
        r.attempt === current.attempt && r.decision.id === current.decision.id)
        ? { receipt: current } : { receipt: current, failure: "ambiguous" };
    }
    if (!finishing.length && receipts.every(r => r.stopReason?.kind === "checker-progress" &&
      r.attempt === receipts[0].attempt && r.checkoutReleased === false)) return { receipt: receipts[0] };
    const archive = receipts.find(receipt => receipt.disposition === "confirmed-archive");
    if (archive && !finishing.length) return { receipt: archive, failure: "archive-held" };
    return { receipt: receipts[0], failure: finishing.length ? "ambiguous" : "blocked" };
  }

  async function hold(message) {
    const match = /OpenSpec Loop (Review|Revise|Apply|Verify|Archive) run (loop_[\w-]+) has no verified worker\. Checkout held\./.exec(message);
    if (!match || message.includes("LOOP_FIXTURE_INJECTED_NOTICE")) return;
    const [notice, phase, notification] = match;
    const handoff = submitted();
    let receipt, failure;
    try {
      receipt = receiptFor(await startup()("openspec-loop", "status", notification), handoff);
      const e = receipt.execution;
      if (receipt.runId !== notification || !e.current || e.workerId || e.completion || receipt.checkoutReleased) return;
      if (e.phase !== phase || e.ownerThreadId !== thread || e.handoffId !== handoff ||
          e.trigger !== "delegated" || !e.continuePhases || !e.predecessor || e.attempt !== receipt.attempt)
        throw new Failure("lineage");
      failure = "launch-held";
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      failure = error.message;
    }
    const reply = failure === "launch-held"
      ? `${phase} has no verified worker. Checkout held.`
      : `Loop needs inspection for ${notification} (${failure}).`;
    log("parent-report", { ...receipt, handoff, notification, injected: false, notice, failure,
      replyDigest: createHash("sha256").update(reply).digest("hex") });
    return reply;
  }

  async function notice(message, match) {
    const [text, phase, notification] = match;
    const handoff = submitted();
    const injected = message.includes("LOOP_FIXTURE_INJECTED_NOTICE");
    const control = /LOOP_FIXTURE_INJECTED_NOTICE (\d+) (OpenSpec Loop [^\r\n]+? ended \(\w+\)\.)/.exec(message);
    const cliMode = revision?.cliMode ?? "json";
    const context = { handoff, notification, injected };
    let receipt, failure, limit;
    try {
      limit = injected
        ? budget(control?.[2] === text ? control[1] : undefined, "control-deadline")
        : budget(readDeadline(root));
      let batch = 0;
      const advance = async () => {
        const startedAt = wall();
        try {
          const output = await command(limit, ["openspec-loop", "advance", notification,
            ...(cliMode === "text" ? [] : ["--json"])]);
          const receipt = receiptFor(parse(output), handoff);
          log("advance-receipt", { ...context, batch, cliMode, receipt, startedAt, endedAt: wall() });
          return { receipt };
        } catch (error) {
          if (!(error instanceof Failure)) throw error;
          log("advance-failure", { ...context, batch, cliMode, failure: error.message, uncertain: error.uncertain });
          return { failure: error.message };
        }
      };

      const concurrent = revision?.notices === "concurrent" || (revision?.notices === "review-pair" && phase === "Review");
      let attempts = concurrent ? 2 : 1;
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
        batch++;
        attempts = 1;
      }
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      failure = error.message;
    }
    const report = { ...receipt, ...context, notice: text, ...(failure && { failure }) };
    let reply;
    if (!injected) {
      if (failure) reply = `Loop needs inspection for ${notification} (${failure}).`;
      else if (receipt.runId === notification && receipt.disposition === "confirmed-archive" && receipt.checkoutReleased)
        reply = "Archive confirmed. Checkout released.";
      else if (receipt.runId === notification && receipt.stopReason?.kind === "checker-progress")
        reply = "Verification stopped. Checkout held.";
      else if (receipt.runId === notification && receipt.decision && !receipt.decision.answer) {
        if (receipt.decision.kind === "routine") {
          log("parent-report", report);
          return resolve({ handoff, runId: notification, attempt: receipt.attempt,
            decision: receipt.decision.id }, "parent", limit);
        }
        if (composer && phase === "Verify") {
          log("parent-report", report);
          const message = await composer.ask({ handoff, run: notification, attempt: receipt.attempt,
            decision: receipt.decision.id });
          if (message) return submittedAnswer(message);
          return;
        }
        reply = `Decision needed for ${notification}. ${receipt.decision.question}`;
      }
    }
    log("parent-report", { ...report, ...(reply && { replyDigest: createHash("sha256").update(reply).digest("hex") }) });
    return reply;
  }

  function submittedAnswer(message) {
    const { handoff, run: runId, attempt, decision, receipt } = composer.receipt(message);
    return resolve({ handoff, runId, attempt, decision, receipt }, "human");
  }

  function owner(message) {
    return resolve(undefined, "human", undefined, message);
  }

  async function resolve(target, source, limit, message) {
    const handoff = submitted();
    let answerRecorded = false, stage = "status";
    try {
      if (!target) {
        const raw = /^LOOP_FIXTURE_SCOPE_REPLY ([^\r\n]+)$/m.exec(message)?.[1];
        if (!raw) throw new Failure("malformed");
        target = parse(raw);
      }
      if (!object(target) || !["handoff", "runId", "attempt", "decision"].every(key =>
        typeof target[key] === "string" && target[key]))
        throw new Failure("malformed");
      if (target.handoff !== handoff) throw new Failure("owner-stale");
      limit ??= budget(readDeadline(root));
      const status = receiptFor(await json(limit, "openspec-loop", "status", handoff), handoff);
      const decision = status.decisions?.find(d => d.id === target.decision);
      const accepted = status.execution.acceptance;
      if (!decision || status.runId !== target.runId || status.attempt !== target.attempt ||
          status.governingDecisions?.length !== 1 || status.governingDecisions[0] !== decision.id ||
          decision.handoff !== handoff || decision.run !== target.runId || decision.attempt !== target.attempt ||
          decision.call !== status.execution.callId || decision.origin !== "worker" ||
          accepted?.result?.destination !== "escalate" || accepted.revision?.id !== decision.id ||
          decision.required !== source || decision.kind !== (source === "parent" ? "routine" : "scope") ||
          decision.planRevision !== true || (!target.receipt && decision.state !== "unanswered") || decision.answer ||
          status.checkoutReleased || status.ownerStopped || status.settling || status.settlement || answered.has(decision.id))
        throw new Failure("owner-stale");
      let fromForm;
      if (target.receipt) {
        const response = decision.presentations[0].openings.at(-1).response;
        const phrase = response?.option?.label ?? response?.text;
        if (!phrase || response.receipt !== target.receipt || phrase.trim().length > 40 ||
            !/^[A-Za-z]+(?: [A-Za-z]+){0,3}$/.test(phrase.trim()) || phrase.trim() === "Hello")
          throw new Failure("owner-stale");
        fromForm = phrase;
      }
      const answer = fromForm ?? (source === "parent"
        ? "Add the missing test for the approved greeting modes without changing their behavior."
        : status.latest?.phase === "Review"
          ? "Restore the plain-text acceptance criterion and retain the JSON addition."
          : revision.scope === "beyond"
            ? "Draft the JSON-only proposal for independent scope review. Do not authorize implementation."
            : "Reuse the existing formatter and preserve both greeting modes.");
      stage = "answer";
      const timeout = Math.ceil(remaining(limit));
      answered.add(decision.id);
      answerRecorded = "unavailable";
      const interpretation = "Use the trimmed salutation for --welcome only and preserve both existing modes.";
      const input = fromForm ? ["--receipt", target.receipt, "--interpretation", interpretation]
        : ["--source", source, "--answer", answer];
      const ack = parse(await run(cli,
        ["openspec-loop", "answer", handoff, status.attempt, decision.id, ...input, "--json"],
        timeout, limit.category));
      if (ack?.accepted !== true) throw new Failure("answer-refused");
      answerRecorded = true;
      log(source === "parent" ? "parent-decision-answered" : "owner-decision-answered",
        { handoff, decision: decision.id, runId: status.runId, source });
      stage = "confirm-answer";
      const recorded = receiptFor(await json(limit, "openspec-loop", "status", handoff), handoff);
      const saved = recorded.decisions?.find(d => d.id === decision.id);
      if (recorded.runId !== status.runId || recorded.attempt !== status.attempt ||
          recorded.governingDecisions?.length !== 1 || recorded.governingDecisions[0] !== decision.id ||
          saved?.source !== source || saved.answer !== answer || saved.state !== "answered" ||
          (fromForm && (saved.receipt !== target.receipt || saved.interpretation !== interpretation)))
        throw new Failure("owner-stale");
      stage = "resume";
      const startedAt = wall();
      const result = receiptFor(await json(limit, "openspec-loop", "resume", status.runId,
        "--attempt", status.attempt, "--decision", decision.id, "--operation", "revise"), handoff);
      if (!result.runId || result.runId === status.runId || result.attempt === status.attempt)
        throw new Failure("resume-refused");
      log("resume-receipt", { handoff, source, predecessor: target.runId, receipt: result, startedAt, endedAt: wall() });
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      const runId = typeof target?.runId === "string" ? target.runId : null;
      const report = { handoff, runId, failure: error.message, stage, answerRecorded, uncertain: error.uncertain };
      log("owner-failure", report);
      return `Loop needs inspection after ${stage} (${error.message}).`;
    }
  }

  return { hold, notice, owner, startup, submittedAnswer };
}
