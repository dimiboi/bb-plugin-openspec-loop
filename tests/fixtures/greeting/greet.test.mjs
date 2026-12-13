import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { test } from 'node:test';
test('greets in plain text', () => {
  assert.equal(execFileSync(process.execPath, ['greet.mjs', 'Ada'], { encoding: 'utf8' }), 'Hello, Ada!\n');
});
