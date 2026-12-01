# Proposal

## Why

OpenSpec Loop invokes stock BB Workflows from the server. In a desktop session with no Node on the server's PATH, the packaged BB CLI's Node shebang can fail with exit 127 during startup validation or later history reads, as seen in one real project run. Another project worked around the failure with a user-local Node link.

## What Changes

- Make server-side workflow validation, listing, paginated history and stop work with the installed BB launcher or runtime when the server's PATH cannot resolve Node.
- Preserve explicit CLI selection and support the packaged CLI, native executables and platform launchers. Preserve the full inline workflow argument on Windows.
- Report a launch diagnostic when the selected CLI cannot start. Preserve workflow errors and send each control request once.
- Reproduce the original failure with a real packaged CLI and validate the full workflow through the fixed path in a disposable BB instance.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` gains server-side stock CLI launch support without a PATH-resolved Node and retains owning-thread context across controls.

## Impact

The production change is scoped to the invocation boundary in `src/stock.ts`, using the pinned BB SDK process helpers where viable. Tests exercise the launch boundary and disposable stock integration. The stock workflow architecture, worker model and native archive protocol stay in place.
