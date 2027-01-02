# Sandook

Read [docs/contracts.md](docs/contracts.md) before changing behaviour. It is the specification:
change it first, then the code. [docs/plan.md](docs/plan.md) says why.

## Commands

- `make setup` installs dependencies and git hooks.
- `make check` must pass before a commit.
- `make test-browser` (plugin sandbox) and `make test-e2e` (the built shell) use the installed Chrome, headless. They cover core, the shell and plugins.
- `make test-models` runs the real OCR models in the same Chrome. Run it after a change in `packages/ai`. The first run downloads 60 MB.
- The full suites are slow, so run them once, at the end of the task. While working, run only what the change touches: `pnpm exec vitest run <file>`, or `pnpm exec vitest run --config tests/e2e/vitest.config.ts <name>`. A small follow-up, such as a style tweak, needs no full run of its own.
- `make format`, `make build`, `make dev` (the shell on the fake core), `pnpm run dev` (tests in watch mode).

## Code rules

Lint enforces the first five.

- `packages/` never imports from `apps/` or `plugins/`, and never names an app.
- Apps and plugins import only `@sandook/sdk` and `@sandook/ui`. The shell also imports
  `@sandook/core`, and `apps/shell/src/internal-apps.ts` is the one place that names other apps,
  loading their code with `import()`.
- Only `packages/core` touches IndexedDB, OPFS, Web Locks and Dexie.
- Core has no React.
- `packages/sync` has no storage and does not import core. Core implements its `SyncStore`.
- `packages/ai` has no storage and does not import core. Only it imports LiteParse and Tesseract.
- The shell has no storage code.
- One bound `Sdk` per app. No call accepts an app ID.
- Keep core logic pure where it can be: clock, merge, schema check and backup format take their
  inputs, including time and device ID.
- Spike code on the `spikes` branch is a reference, not a starting point.
- UI tests use the in-memory core from `@sandook/core/testing`.
