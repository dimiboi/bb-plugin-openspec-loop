# Design

## Context

`src/host-detached.ts` selects candidates from `ps` and uses Linux procfs to inspect their working directories and open files. The per-descriptor read currently catches every error. The enclosing catch treats any `ENOENT` from the cwd read or descriptor listing as possible process exit. The coordinator uses the host scan for clearance and settlement, and stale preparation release calls the same scan.

## Goals

Keep the evidence check local to the Linux host scanner and convey incomplete observations through the existing host error path. Bound the additional work on a candidate even if many of its descriptors close.

## Decisions

1. **Classify errors at the operation that produced them.** Denial and unexpected errors produce a coverage failure immediately. For `ENOENT` or `ESRCH` that could describe the whole candidate, use at most one signal-zero check. First read `/proc/self/status` and require exactly one `NStgid` value equal to `process.pid`. Multiple values indicate a nested PID namespace even when one happens to match. Only a signal check returning `ESRCH` in the shared namespace proves absence. A zombie can still respond to signal zero until it is reaped, and a live or uncertain PID leaves missing process-wide evidence unresolved.
2. **Check the descriptor table when the listing is empty or a listed link vanishes.** Only a listed descriptor's `ENOENT` can be classified as an individual closure. Continue reading the other listed descriptors and verify table visibility once using a positive `FDSize` from `/proc/<pid>/status`. A thread-group leader can exit after the cwd read succeeds, leaving an empty list or a vanished link while a sibling thread stays alive. Zero or malformed table evidence blocks, as does a denied or unexpected status read. A status read returning `ENOENT` or `ESRCH` follows the same bounded absence check. The procfs observations remain a point-in-time scan. [Linux procfs status fields](https://www.kernel.org/doc/html/latest/filesystems/proc.html#process-specific-subdirectories) and [descriptor directory semantics](https://man7.org/linux/man-pages/man5/proc_pid_fd.5.html).
3. **Use a bounded Linux coverage diagnostic.** The prefix and fields are `Linux process coverage incomplete: pid=<n> operation=<cwd|fd-list|fd-link|fd-table> code=<errno|unknown>`. A failed link read can append its descriptor number. Use the existing pinned-host wrapper to carry the diagnostic to a blocked clearance, the current settlement report or an explicit close failure. A successful process match still carries the evidence required by the existing detached-process requirement.

## Risks and verification

A synchronized Linux probe observed `ENOENT` after closing one previously listed descriptor while its process remained live. After reaping the child, cwd and descriptor listing returned `ENOENT` and the signal check returned `ESRCH` in the matching namespace. A separate probe observed `EACCES` from a live process whose procfs reads were denied. A multithreaded probe observed `ENOENT` for cwd and `FDSize: 0` after the leader exited while another thread remained. These observations justify the narrow checks. The hosted traces establish working-directory denials and held claims. The processes' owners, liveness at the time and relationship to the original stalls remain unknown.

Use synchronized, owned Linux child processes for real procfs behavior, and deterministic errors at the read boundary for cases that would otherwise depend on timing or runner privileges. The expected observations in ordinary deliveries are that a closed descriptor with a visible table can be skipped and that a real denial still produces a coverage blocker with its operation and error code. A release after a denied read, or a blocker for a verified individual closure with otherwise complete coverage, disproves the expected behavior.
