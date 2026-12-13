import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';

const dir = new URL('../../../.live-probe/', import.meta.url);
await mkdir(dir, { recursive: true });
const greeting = { message: 'Hello, Ada!' };
if (process.argv[2] === 'produce') {
  await writeFile(new URL('greeting.json', dir), JSON.stringify(greeting) + '\n');
  await writeFile(new URL('ready', dir), 'ready\n');
  const deadline = Date.now() + 150_000;
  for (;;) {
    try { await access(new URL('release', dir)); break; } catch {}
    if (Date.now() > deadline) throw new Error('First-child barrier timed out');
    await setTimeout(100);
  }
  console.log('greeting produced after barrier release');
} else if (process.argv[2] === 'verify') {
  const actual = JSON.parse(await readFile(new URL('greeting.json', dir), 'utf8'));
  if (JSON.stringify(actual) !== JSON.stringify(greeting)) throw new Error('Unexpected greeting');
  await writeFile(new URL('checked.json', dir), JSON.stringify({ checked: true, ...actual }) + '\n');
  console.log('greeting independently checked');
} else {
  throw new Error('Expected produce or verify');
}
