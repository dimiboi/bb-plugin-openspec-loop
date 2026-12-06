# Proposal

## Why

An OpenSpec Loop parent spent about 14 minutes polling a running workflow after interpreting “follow the run through native archive confirmation and checkout release” as a request for continuous monitoring. BB already wakes the originating thread when the workflow finishes, so the launch instructions can make the expected follow-up explicit.

## What Changes

- For a bound active start or resume, tell the owner in the launch receipt that BB will wake the parent and that it will report the Loop outcome after waking.
- Treat requests for the final outcome, such as “follow it through,” as completion follow-up. End the parent turn after the receipt and use the existing completion notice to check the bound run.
- Keep on-demand progress to a single status check. Reserve continuous monitoring for explicit requests for live updates during the run, and surface the existing live preview when available.
- Exercise the original wording with the provider and model that polled and verify that the parent goes idle before workflow completion and reports the Loop outcome after the notice.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` defines how the parent handles requests for the final outcome and what the active launch receipt tells the owner.

## Impact

- Updates the shipped parent skill, the progress guide, and coverage of the packaged launch receipt. Uses existing BB Workflows notifications and Loop status.
