# Milestone 1

Build the shell, registry, SDK, records, merge engine, files, encrypted backup, Notes and an example plugin. [contracts.md](contracts.md) is the specification.

Done when:

- A note survives export, wiped storage and restore.
- Opening the shell does not download Notes.
- The example plugin works in the sandbox with only its granted permissions.

## Pieces

| # | Piece | Depends on |
|---|---|---|
| 1 | Workspace, tooling, `packages/sdk` (types, manifest check, errors) and the `Core` interface the shell uses | |
| 2 | `packages/core`: clock, merge engine, records, schema check, migrations | 1 |
| 3 | `packages/core`: files, access, backup and restore | 1, 2 |
| 4 | Bridge, plugin frame, plugin install, SDK client over a port | 1 |
| 5 | `apps/shell`: navigation, launcher, command palette, settings, storage and backup screens | 1 |
| 6 | `apps/notes` | 1, 5 |
| 7 | `plugins/example`, end-to-end tests, attack cases from the spike | all |

Search in this milestone is plain text matching over the fields a manifest declares. Embeddings come in milestone 4.

## Rules for the code

- `packages/` never imports from `apps/` or `plugins/`, and never names an app. Lint enforces it.
- Apps import only `@sandook/sdk` and `@sandook/ui`. The one exception is `apps/shell/src/internal-apps.ts`, which hands the internal apps to core and loads their code with `import()`.
- Only `packages/core` touches IndexedDB, OPFS and Web Locks.
- Core has no React. The shell has no storage code.
- One bound `Sdk` per app. The core binds the app's identity when it makes one, and no call accepts an app ID.
- Core code that can be pure is pure: clock, merge, schema check and backup format take their inputs, including time and device ID.
- Spike code is a reference, not a starting point.
