# Working on the Klasownia API

- Keep one Minimal API project in `src/` and one xUnit v3 project in `tests/`.
  Use `Program.cs` for startup, built-in dependency injection and route wiring.
- Group endpoints and rules by feature. Validate requests at the HTTP boundary.
  Use EF Core directly and keep persistence entities separate from HTTP DTOs.
- Run `scripts/check-api.sh` from the repo root. Test HTTP behavior through
  `WebApplicationFactory<Program>`.

## C# conventions

- Use file-scoped namespaces, explicit access modifiers and braces. Name private
  instance fields `_camelCase` and constants and static readonly fields
  `PascalCase`. Use `var` when the initializer makes the type clear.
- Keep one primary type per file. Prefer sealed implementations and primary
  constructors for simple injection. End async method names with `Async` and
  put `CancellationToken` last unless the framework fixes the signature.
- Use `///` to document public contracts, including units, defaults, failure
  cases and side effects that callers cannot infer from the signature.

## Persistence and secrets

- When adding SQLite, apply EF migrations automatically at startup with
  `Database.MigrateAsync()` before serving requests. Do not use `EnsureCreated`.
- Test migrations against isolated temporary SQLite files. Cover both fresh
  databases and upgrades with existing data. Never use a developer database.
- Keep secrets in environment variables or .NET user secrets. Never commit or
  log credentials, tokens or key material.
