// Runs in the disposable BB runtime, outside the installed Loop package.
import { appendFileSync, existsSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { Server } from "node:http";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = process.env.LOOP_PACKAGED_OBSERVER;
const file = name => join(root, name);
const record = (action, fields = {}) =>
  appendFileSync(file("boundary.jsonl"), JSON.stringify({ action, ...fields }) + "\n");
const stock = pathname => /\/plugins\/workflows(?:\/(?:cli|rpc|http|ws)(?:\/|$)|$)/i.test(pathname);
function blockStockCommand(args) {
  if (args?.includes("workflows") || args?.some(arg => /(?:^|[;&|]\s*)bb\s+workflows(?:\s|$)/i.test(arg))) {
    record("stock-attempt", { transport: "process" });
    throw new Error("Workflows commands are disabled");
  }
}
const spawn = childProcess.ChildProcess.prototype.spawn;
childProcess.ChildProcess.prototype.spawn = function (options) {
  blockStockCommand(options.args);
  return Reflect.apply(spawn, this, [options]);
};
for (const name of ["execFileSync", "spawnSync", "execSync"]) {
  const operation = childProcess[name];
  childProcess[name] = function (command, args, ...rest) {
    blockStockCommand([command, ...(Array.isArray(args) ? args : [])]);
    return Reflect.apply(operation, this, [command, args, ...rest]);
  };
}
syncBuiltinESMExports();
const emit = Server.prototype.emit;
Server.prototype.emit = function (event, ...args) {
  if (event === "request" && stock(new URL(args[0].url, "http://fixture.invalid").pathname)) {
    const marker = args[0].headers["x-loop-fixture-guard-probe"];
    if (marker === "qualify") {
      record("stock-unavailable-probe", { transport: "http" });
    } else {
      record(marker === "1" ? "stock-guard-probe" : "stock-attempt", { transport: "http" });
      args[1].writeHead(410).end();
      return true;
    }
  }
  return Reflect.apply(emit, this, [event, ...args]);
};

const fetch = globalThis.fetch;
// Pause exactly one real SDK read. Peers still reach BB and the journal normally.
const pause = file("pause-sdk-read");
const paused = file("sdk-read-paused");
let reads = 0;
async function pauseRead(path) {
  const { route, ordinal } = JSON.parse(readFileSync(pause, "utf8"));
  if (route !== path || ++reads !== ordinal) return;
  reads = 0;
  renameSync(pause, paused);
  const end = Date.now() + 30_000;
  while (existsSync(paused)) {
    if (Date.now() >= end) throw new Error("Fixture SDK read was never released");
    await delay(25);
  }
}

let ownerChecks = 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (stock(url.pathname)) {
    record("stock-attempt", { transport: "fetch" });
    throw new Error("Workflows is unavailable to the packaged Loop fixture");
  }
  if (url.pathname.startsWith("/api/v1/threads/") && existsSync(pause)) await pauseRead(url.pathname);
  const reject = file("reject-launch-owner");
  if (existsSync(reject) && url.pathname ===
      "/api/v1/threads/" + readFileSync(reject, "utf8") + "/default-execution-options") {
    // The first read qualifies the frozen selection. The second is the launch recheck
    // after Loop has reserved Archive and before it can call spawn.
    if (++ownerChecks === 2) {
      unlinkSync(reject);
      ownerChecks = 0;
      record("rejected-launch-check");
      throw new Error("Fixture catalog unavailable at launch recheck");
    }
  }
  if (url.pathname !== "/api/v1/threads" || init?.method?.toUpperCase() !== "POST") {
    const reply = await fetch(input, init);
    if (reply.status === 404 && existsSync(file("observe-deleted-thread-reads")) &&
        (url.pathname.startsWith("/api/v1/threads/") || url.pathname === "/api/v1/terminals")) {
      const body = await reply.clone().json().catch(() => undefined);
      record("deleted-thread-read", { route: url.pathname, thread: url.searchParams.get("threadId"),
        code: body?.error?.code });
    }
    return reply;
  }

  const request = typeof init.body === "string" ? JSON.parse(init.body) : {};
  if (request.originPluginId === "workflows") {
    record("stock-attempt", { transport: "spawn" });
    throw new Error("Workflows worker dispatch is disabled");
  }
  if (request.originPluginId !== "openspec-loop") return fetch(input, init);
  const metadata = request.pluginMetadata;
  const phase = /^\[OpenSpec Loop (\w+) ·/.exec(request.input?.[0]?.text ?? "")?.[1];
  const prepared = file("prepared-review.json");
  const brief = existsSync(prepared) ? JSON.parse(readFileSync(prepared, "utf8")).brief : undefined;
  const briefExcluded = brief?.trimEnd().split("\n").every(line => !init.body.includes(JSON.stringify(line).slice(1, -1)));
  record("spawn-request", { phase, metadata, briefExcluded, at: Date.now() });
  if (existsSync(file("drop-before-spawn"))) {
    unlinkSync(file("drop-before-spawn"));
    record("spawn-request-dropped", { metadata });
    throw new Error("Fixture transport failed before receiving a BB spawn reply");
  }
  const reply = await fetch(input, init);
  if (reply.ok) {
    const body = await reply.clone().json();
    record("spawn-created", { metadata, phase, worker: body.thread?.id ?? body.id });
    const drop = file("drop-spawn-reply");
    // Empty markers still select the next launch. A phase narrows the one-shot fault.
    if (existsSync(drop) && ["", phase].includes(readFileSync(drop, "utf8").trim())) {
      unlinkSync(drop);
      record("spawn-reply-dropped", { metadata });
      throw new Error("Fixture lost the successful BB spawn reply");
    }
  }
  return reply;
};
