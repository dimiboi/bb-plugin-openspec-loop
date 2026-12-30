# OpenSpec Loop

Use one BB project thread to deliver an agreed OpenSpec change. The parent thread coordinates independent Review, Apply, independent Verify and native Archive. Loop runs each phase separately with its own BB worker. Loop keeps the checkout reserved across phases and records findings, decisions and evidence.

## Before you start

Use a BB release from 0.52.0 onward with Plugin SDK 0.6.255 or newer. The macOS or Linux host needs Git, standalone OpenSpec 2.3.0 or newer, the phase skills and a Node runtime suitable for Archive. See [requirements](README.md#requirements).

## In the parent thread

- **Agreed brief** — say “deliver this” after agreeing on the outcome, constraints and acceptance criteria in Explore. The parent prepares the plan first.
- **Ready plan** — run `bb openspec-loop start add-search --continue-phases --json`, replacing `add-search` with your active change name. [Start a handoff](docs/guides/start.md) covers registered stores and checkout selection.

For a full delivery, Loop can launch each settled, unblocked successor through Archive. Omit `--continue-phases` to require explicit parent advance at every step. The parent handles exceptions and confirms the archive and checkout release. It asks you about changes to agreed behavior or authority. A revised plan goes through fresh independent Review, Apply and independent Verify on the same handoff. Use [Loop status](docs/guides/follow-progress.md) to check the handoff. Look for both `disposition: "confirmed-archive"` and `checkoutReleased: true` before treating the delivery as complete. For other outcomes see [recovery](docs/guides/review-repair-resume.md) and [closeout](docs/guides/close-out.md).
