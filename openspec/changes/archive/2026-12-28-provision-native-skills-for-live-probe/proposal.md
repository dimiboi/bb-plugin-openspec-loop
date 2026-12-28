# Proposal

## Why

The live completion probe launched a paid Codex parent that could not start Review because the disposable checkout lacked the native Revise skill. The probe waited until its deadline without testing a single worker completion.

## What Changes

- Give the stock `--live` probe the genuine OpenSpec skills for Revise, Apply and Verify that Loop resolves before Review.
- Check those skills in the disposable checkout before launching the parent. If setup fails, report the failed step and any known affected skill, then clean up without spending a model call.
- Cover the failure and success paths without paid calls and document how to distinguish a setup failure from a wake-up result.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `bb-test-trials` requires the opt-in live completion probe to supply and check its own native phase skills before launch.

## Impact

The change affects the live probe in `tests/bb_live_probe.py`, its fixture tests and `docs/contributor-trials.md`. It uses the existing standalone OpenSpec prerequisite. Loop admission, worker instructions, scripted and mixed-provider trials, and the live verdict rules stay unchanged.
