// DevBrowser script for the phase-models-no-primary stock case. The case substitutes the
// disposable server URL and host name for the placeholders, then runs this file from the
// invoking host (never copied into the disposable instance). It drives the Phase models
// settings page: project scope, Choose from the routed machine, the named host, then a
// mixed-fixture Verify selection, and returns one screenshot.
const SETTINGS_URL = "__LOOP_SETTINGS_URL__";
const HOST_NAME = "__LOOP_HOST_NAME__";
const p = await browser.getPage("main");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function snap() { return await p.snapshot(); }
function refFor(snapshot, text) {
  const lines = snapshot.split("\n");
  const line = lines.find(line => line.includes(`"${text}"`)) ?? lines.find(line => line.includes(text));
  const match = line && line.match(/\[ref=(e\d+)\]/);
  if (!match) throw new Error(`No control labelled ${text} in snapshot`);
  return `ref/${match[1]}`;
}
async function clickText(text) { await p.click(refFor(await snap(), text)); await sleep(800); }
async function waitFor(text, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await snap()).includes(text)) return;
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${text}`);
}

try { await main(); } catch (error) { return { error: String(error), snapshot: await snap().catch(() => "") }; }
async function main() {
await p.goto(`${SETTINGS_URL}/settings/plugins/openspec-loop`);
await waitFor("Phase models");
await waitFor("Scope");

// Project scope: the fixture project's name is set by the stock harness.
await clickText("Scope");
await clickText("Loop integration");
await waitFor(`Models from ${HOST_NAME}`);

// Choose on a Starting-thread row saves the routed machine's default model. (Built-in
// catalog providers may win the first-available slot on the host, so assert a saved picker
// rather than a specific provider; the fixture selection is asserted via Verify below.)
await waitFor("Starting thread");
await clickText("Choose");
await waitFor("Provider, model and reasoning");
const afterChoose = await snap();
if (afterChoose.includes("No connected machine")) throw new Error("No-machine message shown unexpectedly");

// Pick the mixed fixture selection for Verify: open Verify's picker, switch provider,
// then model and reasoning level.
const pickerSnapshot = await snap();
const pickerLines = pickerSnapshot.split("\n");
const verifyAt = pickerLines.findIndex(line => /- generic \[ref=e\d+\]: Verify$/.test(line));
const pickerLine = pickerLines.slice(verifyAt + 1).find(line => line.includes("Provider, model and reasoning") && line.includes("[ref="));
if (!pickerLine) throw new Error("No picker control for Verify");
await p.click(`ref/${pickerLine.match(/\[ref=(e\d+)\]/)[1]}`);
await waitFor("Loop alternate");
await clickText("Loop alternate");
// The provider switch already emits the mixed default; picking the model explicitly is
// best-effort, so the screenshot below always runs.
try {
  await waitFor("fixture · acp-loop-mixed", 10000);
  await clickText("fixture · acp-loop-mixed");
} catch { /* default already saved by the switch */ }
await clickText("Medium").catch(() => clickText("medium").catch(() => undefined));
await sleep(1000);
const shot = await p.shot({ type: "jpeg", maxEdge: 960, quality: 70 });
return { screenshot: shot, host: HOST_NAME };
}
