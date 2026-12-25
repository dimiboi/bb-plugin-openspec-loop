# OpenSpec Loop

Use one BB project thread to deliver an agreed OpenSpec change. The parent thread coordinates independent Review, Apply, independent Verify and native Archive. Each phase runs separately in BB Workflows. Loop keeps the checkout reserved across phases and records findings, decisions and evidence.

## Before you start

Use a BB release from 0.52.0 onward with Plugin SDK 0.6.255 or newer and Workflows enabled. The macOS or Linux host needs Git, standalone OpenSpec 2.3.0 or newer, the phase skills and a Node runtime suitable for Archive. See [requirements](README.md#requirements).

## In the parent thread

- **Agreed brief** — say “deliver this” after agreeing on the outcome, constraints and acceptance criteria in Explore. The parent prepares the plan first.
- **Ready plan** — run `bb openspec-loop start add-search --json`, replacing `add-search` with your active change name. [Start a handoff](docs/guides/start.md) covers registered stores and checkout selection.

The parent advances each completed run and reports decisions that need your input. Use [Loop status](docs/guides/follow-progress.md) to check the handoff. Look for both `disposition: "confirmed-archive"` and `checkoutReleased: true` before treating the delivery as complete. For other outcomes see [recovery](docs/guides/review-repair-resume.md) and [closeout](docs/guides/close-out.md).
