## ADDED Requirements

### Requirement: Workers report only after their own commands exit

Each Review, Revise, Apply, Repair and Verify worker's instructions SHALL forbid ending a turn before submitting the workflow result. They SHALL direct the worker to split a command that cannot finish within its foreground limit into smaller foreground commands, or to wait for it inside the same call. A worker that cannot wait for a command SHALL stop it, then report blocked and name it. When the phase `result` returns a correction, the worker SHALL follow it and submit again in the same call.

#### Scenario: A check runs longer than the foreground limit

- **WHEN** a worker needs a test suite that runs longer than its foreground command limit
- **THEN** the worker runs it as smaller foreground commands, or runs it in the background and waits for it inside the same call
- **AND** the worker submits its workflow result only after every command it started has exited

#### Scenario: A worker cannot wait for a command

- **WHEN** a command the worker started will not finish in this call
- **THEN** the worker stops it, reports blocked and names the stopped command and the checks it leaves unfinished

### Requirement: Phase results wait for the worker's background work

When a worker submits a phase `result` of any kind while BB reports live background tasks for that worker's thread, Loop SHALL refuse it with a correction naming each task by ID and description. Loop SHALL record nothing for a refused result: no verdict, no automatic retry, no owner decision and no handoff change. When BB cannot list the tasks, Loop SHALL accept the result as before.

#### Scenario: A worker reports while its test suite runs in the background

- **GIVEN** an Apply worker has started its full test suite as a background task
- **WHEN** it submits a blocked result saying the suite has not finished
- **THEN** Loop refuses the result with a correction naming the running task and telling the worker to wait for it or stop it, then submit again in the same call
- **AND** Loop records no verdict and starts no automatic retry for that call

#### Scenario: The worker submits again after its commands exit

- **GIVEN** Loop refused a worker's result because a background task was live
- **WHEN** the task exits and the worker submits a done result in the same call
- **THEN** Loop accepts and records the result as it would any other result for that phase

#### Scenario: A worker stops a stuck command and reports blocked

- **GIVEN** Loop refused a worker's result because a background task was live
- **WHEN** the worker stops the task and submits a blocked result naming it
- **THEN** Loop accepts the blocked result and routes it under the existing blocked-result rules, including one fresh retry when those rules allow it

#### Scenario: BB cannot list the worker's background tasks

- **WHEN** a worker submits a result and BB's background-task listing for its thread fails
- **THEN** Loop accepts the result without the background-task check
- **AND** writer settlement still checks that worker's background tasks before releasing the checkout
