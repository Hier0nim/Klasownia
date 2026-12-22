# Web tests

From the repo root, follow the [testing policy](../../../docs/testing.md)
and run the [web checks](../../../docs/development.md#checks).

- Start in the [owning domain](../../../docs/testing.md#find-a-web-test).
  Add a failing case at the lowest level that can reproduce the bug.
  Keep the input and expected outcome in the test. Share repeated setup
  within the domain. Move helpers to `support/` only when several domains
  use them. Keep database setup out of unit tests.
- Use typed fixtures. Pass malformed input through the public validation
  boundary as `unknown`. Keep strict checks enabled for tests and helpers.
- Use `createTestContext(t)` for each database. For conflicts, open two
  handles on one context and verify the state after rejection and retry.
- Reserve browser tests for interactions and native browser behavior.
  Keep storage-only pages out of the application build. Release extra
  contexts, servers and file handles even when an assertion fails.
- When removing a feature, remove its unused fixtures and assertions.
  Keep independent checks for keyboard, touch and focus behavior.
