# Sandook

Read [docs/contracts.md](docs/contracts.md) before changing behaviour. It is the specification:
change it first, then the code. [docs/plan.md](docs/plan.md) says why.

## Commands

- `make setup` installs dependencies and git hooks.
- `make check` must pass before a commit.
- `make test-browser` (plugin sandbox) and `make test-e2e` (the built shell) use the installed Chrome, headless. Run them after changes to core, the shell or a plugin.
- `make format`, `make build`, `make dev` (the shell on the fake core), `pnpm run dev` (tests in watch mode).

## Code rules

Lint enforces the first four.

- `packages/` never imports from `apps/` or `plugins/`, and never names an app.
- Apps and plugins import only `@sandook/sdk` and `@sandook/ui`. The shell also imports
  `@sandook/core`, and `apps/shell/src/internal-apps.ts` is the one place that names other apps,
  loading their code with `import()`.
- Only `packages/core` touches IndexedDB, OPFS, Web Locks and Dexie.
- Core has no React.
- The shell has no storage code.
- One bound `Sdk` per app. No call accepts an app ID.
- Keep core logic pure where it can be: clock, merge, schema check and backup format take their
  inputs, including time and device ID.
- Spike code on the `spikes` branch is a reference, not a starting point.
- UI tests use the in-memory core from `@sandook/core/testing`.
