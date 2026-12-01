import { createInterface } from "node:readline";

// Supply the literal model to stock validation without a Codex account or a turn.
const replies = {
  initialize: { userAgent: "loop-fixture" },
  "model/list": { data: [{ id: "gpt-6.2-sol", model: "gpt-6.2-sol", isDefault: true }], nextCursor: null },
  "config/read": { config: { model: "gpt-6.2-sol" } },
  "skills/extraRoots/set": {},
};
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line);
  if (id === undefined) continue;
  const result = replies[method];
  process.stdout.write(JSON.stringify(result
    ? { jsonrpc: "2.0", id, result }
    : { jsonrpc: "2.0", id, error: { code: -32601, message: "Unsupported fixture method " + method } }) + "\n");
}
