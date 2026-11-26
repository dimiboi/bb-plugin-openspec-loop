# Spec Delta

## Purpose

Let a change owner explore an idea in a BB thread, hand off an agreed scope, and follow one OpenSpec change through independent checks and archive.

## ADDED Requirements

### Requirement: Archive destination across worker calendars

The loop SHALL use the workspace host's calendar for host and worker Sync destination checks and new Archive invocations. Each new invocation SHALL claim its live grant once through the native BB worker tool, use the pinned planning root, and require quiescence and move evidence tied to that grant before delivery.

#### Scenario: Worker shell and workspace host have different local dates

- **WHEN** the worker's default time zone shows a different date and only that default-zone destination is occupied
- **THEN** Sync checks use the host calendar through the final write check and Archive runs with that calendar under normal worker permissions and OpenSpec validation, skipping spec updates and moving the change once
- **AND** the parent receives the confirmed destination after delivery checks succeed

#### Scenario: Destination collision before Sync

- **WHEN** the host-calendar destination already exists before Sync
- **THEN** the loop reports the collision before writing any main spec

#### Scenario: Midnight rollover

- **WHEN** the host date changes during closeout
- **THEN** the loop and OpenSpec check the applicable destinations in the pinned zone and refuse a collision detected by the launcher or OpenSpec's final collision check
- **AND** after a successful move and loss of the worker response, retained proof of the original invocation lets recovery credit its destination and complete delivery once

#### Scenario: A registered store changes during launch

- **WHEN** the shared registration is remapped after the final worker-side root check
- **THEN** Archive uses the validated mapping and leaves the change at the other root untouched

#### Scenario: Store identity disappears during setup

- **WHEN** the registered store loses its identity during private registry setup
- **THEN** the setup does not recreate it, no planning-root write occurs, and the missing identity is reported

#### Scenario: Worker shell loopback is blocked

- **WHEN** a worker can use the native BB tool and run OpenSpec under inherited permissions but its shell cannot reach the BB CLI
- **THEN** the worker obtains the one-time launch command through the native tool and runs Archive without additional permissions

#### Scenario: Native approval delays the shell launch

- **WHEN** BB holds the claimed command for permission approval and admits it later, including on a later host date
- **THEN** the loop waits under the existing permission policy without expiring the grant or issuing a replacement
- **AND** the launcher rechecks the pinned root, original Verify and Sync evidence, and the current host-calendar destination before starting OpenSpec
- **AND** a collision at that destination or changed inputs blocks launch

#### Scenario: BB refuses admission of the exact shell command

- **WHEN** BB evidence proves the original shell submission was denied or cancelled before admission
- **THEN** the loop preserves the native permission outcome and retires the unused launch permit before releasing either claim or issuing a fresh grant
- **AND** replay of the old launcher starts no Archive process even with its prepared scratch still present
- **AND** the loop holds both claims if invalidation cannot be confirmed
- **AND** a denial or cancellation that cannot be tied to pre-admission leaves settlement unresolved

#### Scenario: Replayed setup recreates the retired launch paths

- **WHEN** replayed setup after cleanup reuses a scratch or permit path or filesystem ID
- **THEN** the replacement has a fresh setup identity and the old launcher starts zero Archive processes
- **AND** a valid launcher must verify the scratch and permit from its claim through the one-use consumption step before it starts OpenSpec

#### Scenario: Stop races the claim or a delayed shell

- **WHEN** Stop fences the assignment while a claim or shell launch is still pending
- **THEN** any unconsumed grant is revoked and its claim yields no command
- **AND** if a native claim already reserved a command, the loop requests interruption through BB and holds both claims until the shell submission and any child are accounted for, including when approval is pending
- **AND** the command is issued for one foreground launch in its assigned turn and the launcher refuses replay

#### Scenario: An interrupted child may still be running

- **WHEN** Stop interrupts a consumed grant and the launcher exits before the child can be accounted for
- **THEN** Stop retains both claims across reload and keeps competing closeout blocked until positive child settlement
- **AND** the parent can record verified quiescence through the existing process settlement operation

#### Scenario: A proven non-launch or pre-move refusal leaves the original change intact

- **WHEN** settled evidence proves non-launch or a supported pre-move validation, incomplete-task, or collision refusal, and the correction restores or preserves the original approved active change and post-Sync evidence
- **THEN** the loop accepts fresh clearance on authorized Resume after the existing checks and pending decisions are resolved

#### Scenario: A correction changes the originally approved evidence

- **WHEN** the worker's previous invocation has settled without moving the change but a correction leaves verified artifacts, implementation, or post-Sync evidence changed
- **THEN** Archive stays pending and reports the mismatch against the original receipts without granting another launch

#### Scenario: The host confirms the move after loss of a worker response

- **WHEN** a settled invocation leaves the active path absent and the host finds the original directory and verified artifacts at a unique destination within the invocation's saved bounds that was absent at claim
- **THEN** recovery confirms the move and completes delivery once after the existing checks pass, even with incomplete command telemetry and no assignment result

#### Scenario: An occupied destination is cleared before delayed launch

- **WHEN** the current destination was occupied at claim, clears before launch, and the settled invocation's complete success record names it
- **THEN** recovery checks that the original active path is absent and the named canonical archive matches the verified artifacts before crediting the move
- **AND** if the exact success proof is missing, the occupancy recorded at claim keeps delivery pending even if the destination now matches

#### Scenario: Identity proof is missing

- **WHEN** the archived directory does not retain a reliable source identity and retained exact-command evidence cannot establish the move
- **THEN** delivery remains pending even if a well-formed worker-writable outcome file claims success

#### Scenario: Earlier worker moved under a different date

- **WHEN** retained command evidence links a successful OpenSpec result naming a different dated destination to the exact granted earlier invocation
- **THEN** the loop checks that the active change is absent and that the named directory belongs to the pinned archive layout and contains the verified artifacts
- **AND** finalization, Stop, and shared-store lookup reuse the persisted proof, with delivery proceeding only after the remaining checks pass

#### Scenario: An older v5 or v6 run has its original checked destination

- **WHEN** a settled pre-upgrade v5 or v6 attempt has a matching archive at the exact recorded destination and complete delivery evidence, with no usable command event
- **THEN** recovery uses the existing saved-destination checks and completes delivery once
- **AND** that compatibility path supplies no authority for a different dated destination

#### Scenario: Only an identical candidate or incomplete command evidence remains

- **WHEN** the outcome is uncertain, including an interrupted launch without sufficient move or safe-retry evidence, or a legacy move with only a pre-existing or later identical directory as a lead
- **THEN** delivery stays pending, the parent receives the missing or conflicting evidence, and recovery issues zero Archive commands
- **AND** for a legacy grant, the owning parent can submit a reference to a retained command record with the destination still unknown

### Requirement: Post-move delivery from version 3 evidence

The loop SHALL reconcile an already-moved version 3 run using its saved Verify and Sync records and independently checkable evidence for any required historical fact missing from them. It SHALL persist reconciliation gaps across interruptions, preserve owner decisions, and use the existing completion report.

#### Scenario: Original evidence covers the pinned layout

- **WHEN** the exact move, archived plan, implementation, expected Sync effects, and applicable index state match the original records and the live spec tree matches the saved version 3 post-Sync tree including modes
- **THEN** recovery records the evidence used and completes delivery once, including after Stop, reload and Resume
- **AND** an unchanged rewrite can pass using the saved mode-bearing tree without per-file expected modes, with zero Sync writes and zero additional Archive moves

#### Scenario: Stock v3 evidence leaves historical ownership unknown

- **WHEN** an unchanged run has ordinary stock v3 records and the live specs belong to the implementation worktree, but the historical owner is unproven
- **THEN** recovery reports the missing ownership proof and keeps delivery pending even when the recorded implementation index and post-Sync tree match

#### Scenario: Specs belong to a separate Git worktree

- **WHEN** the actual worktree owning the specs has an index outside the v3 implementation index, including a nested worktree at the specs path
- **THEN** the loop requires its staged entries at both Verify and post-Sync to match each other and the live entries
- **AND** matching post-Sync and live entries leave delivery pending if Verify proof is missing or records different staged entries

#### Scenario: A required fact cannot be established

- **WHEN** proof of historical Git ownership or absence, staged entries, or an explicitly required intended permission mode is unavailable or the live evidence conflicts, including a mode-only change
- **THEN** recovery preserves the archive and reports the fact and checkpoint, the accepted source if one could exist, and that delivery remains pending

#### Scenario: Parent supplies evidence after Stop and reload

- **WHEN** the owning parent submits checkable historical evidence for a durable pending gap after Stop and reload
- **THEN** the loop records it against the same gap for use on authorized Resume and preserves any unanswered post-move decision or rejection
- **AND** stale or duplicate submissions cannot authorize a move, override a decision, or create a second completion report
