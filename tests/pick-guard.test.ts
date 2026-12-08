import assert from "node:assert/strict";
import test from "node:test";
import { ARM_MS, createPickGuard } from "../src/pick-guard.ts";

test("a fresh press authorises one change, a stale or absent press authorises none", () => {
  let t = 0;
  const guard = createPickGuard(() => t);
  guard.arm("all|Review");
  assert.equal(guard.consume("all|Review"), true);
  assert.equal(guard.consume("all|Review"), false);
  guard.arm("all|Review");
  t += ARM_MS + 1; // popover dismissed, unrelated re-render later
  assert.equal(guard.consume("all|Review"), false);
  assert.equal(guard.consume("all|Build"), false);
});
