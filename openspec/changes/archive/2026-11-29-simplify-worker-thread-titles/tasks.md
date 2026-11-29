# Tasks

## 1. Worker display titles

- [x] 1.1 In `tests/coordinator.test.ts`, capture the title and metadata role supplied to `threads.spawn`. Exercise the creation path for each role using a named change and assert all four role/title pairs against literal expectations. Run the cases and confirm they detect the old title format.
- [x] 1.2 Update the title argument in `src/coordinator.ts` to capitalize the role and append the spaced middle dot and exact change name. Run the coordinator tests and confirm the four title assertions and existing worker reuse checks pass.
