# Spec Delta

## ADDED Requirements

### Requirement: Packaged recovery across BB restarts

Disposable scripted trials SHALL distinguish recovery on plugin load from explicit parent recovery using the original BB events, saved Loop records and observed worker launches. Each trial SHALL establish the intended interruption point, use a bounded passive observation window and record the outcome before issuing any command that can reconcile a handoff.

#### Scenario: An active Review is interrupted

- **GIVEN** a granted delivery with an active, cleared Review worker
- **WHEN** the trial restarts the disposable host daemon and server during Review
- **THEN** it verifies the exact turn, structured restart evidence, saved interruption, suspended grant, one parent notice, retained checkout and zero successors before explicit recovery
- **AND** after eligible explicit resume it verifies one replacement Review, automatic progress from its fresh success and a single confirmed archive with checkout release
- **WHEN** the trial instead stops the same kind of running Review through owner Stop
- **THEN** it verifies revoked delegation, no automatic successor and parent-driven progress after explicit recovery

#### Scenario: BB completes Review before Loop records the result

- **GIVEN** a successful terminal BB turn with a saved Review acceptance, one worker launch and no Loop completion yet
- **WHEN** the trial restarts only the disposable server in that interval, once by orderly shutdown and separately by forced termination
- **THEN** each case verifies that the gap survived shutdown and the plugin recovered the original completion and sent one exact parent notice before any parent command, with no successor launch
- **AND** explicit parent advance starts Apply once and the original grant permits delegated Verify and Archive, with four distinct launches in total, one native archive and parent-confirmed release

#### Scenario: The same pauses end without a restart

- **WHEN** the running Review or its completion callback is released normally
- **THEN** each control observes four worker launches, three delegated transitions and only the final Archive notice before parent closeout
- **AND** a missed pause, unavailable evidence or an intervening recovery command cannot qualify as proof of automatic recovery
