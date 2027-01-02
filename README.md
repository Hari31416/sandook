# Sandook

A browser platform for small apps that share files, models and search. Everything stays on the device unless you turn on sync or grant a plugin access to a named host.

Live copy at [sandook.hari31416.in](https://sandook.hari31416.in). Milestones 1 to 3 are done. Shared Ask search, QR transfer and a sync relay are planned next. See [docs/plan.md](docs/plan.md).

## What works today

- **Built-in apps.** Notes for Markdown with attached files, Scan to read the text in PDFs and pictures, PDF tools to merge, split, shrink and build PDFs from images, and Image tools to resize, shrink and convert images. Each app loads only when opened.
- **Sandboxed plugins.** Install external apps from a URL, inspect the permissions they ask for, and run them in a sandboxed iframe with optional host-proxied requests to listed hosts. A reference habit tracker lives in [plugins/example](plugins/example/README.md).
- **Websites.** Add external sites under Settings so they sit beside your apps on the home screen, sidebar and search. They open in a new tab with no access to Sandook data.
- **Storage, search and actions.** One core store in IndexedDB and OPFS, text search across the fields each app declares, and "Send to..." actions between apps.
- **Models on the device.** Scan, and any plugin you allow, can read text with Tesseract or OCRia-nano. You download a model once, and your files are never uploaded to read them.
- **Backup and sync.** Encrypted backup and restore, offline sync files, and two-way device sync over WebRTC with pairing codes, confirmation and resumed file transfers. Nothing contacts a relay or STUN server until you link a device.

Sandboxed plugins need a browser that enforces the `Connection-Allowlist` header, which Chrome does from version 152. Elsewhere Sandook lists the plugin but does not run it. Edge has not been tested yet.

## Repository layout

- `apps/shell` is the host app, launcher, command palette and settings.
- `apps/notes`, `apps/scan`, `apps/pdf-tools` and `apps/image-tools` are the built-in apps.
- `packages/sdk` is the published [`@sandook/sdk`](https://www.npmjs.com/package/@sandook/sdk) package with types, manifest validation and client helpers.
- `packages/core` owns storage (IndexedDB, OPFS, Web Locks), merge, backup and plugin sandboxing.
- `packages/sync` holds the sync protocol, pairing and WebRTC transport with no storage code.
- `packages/ai` runs the OCR models in workers, with no storage code.
- `packages/ui` holds shared UI components and design tokens.
- `plugins/example` is the sandboxed habit tracker plugin.
- `docs/` holds the specification ([contracts.md](docs/contracts.md)), the [plan](docs/plan.md), the [plugin guide](docs/plugin-guide.md) and milestone notes.

## Build a plugin

Install `@sandook/sdk` from npm and follow [Writing a Sandook plugin](docs/plugin-guide.md). The exact rules live in [docs/contracts.md](docs/contracts.md).

## Setup

Needs Node 26 (see `.node-version`), pnpm 10 or newer (which switches to the pinned version in `package.json`), and [uv](https://docs.astral.sh/uv/) for the git hooks.

```sh
make setup
make check
```

Common commands (`make help` lists all of them):

- `make dev` runs the shell on the in-memory fake core.
- `make run` builds and previews the shell on the real core.
- `make test-browser` runs plugin sandbox tests in headless Chrome.
- `make test-e2e` runs end-to-end tests against the built shell in headless Chrome.
- `make build` builds the shell and publishable packages.
- `make format` formats the repository with Prettier.

## Deploy

The shell is static files only, with custom headers (`_headers`) for COOP/COEP and the plugin sandbox. GitHub Pages cannot set those headers, so deployment targets Cloudflare.

To put your own copy on Cloudflare, copy `.env.example` to `.env`, set your domains, run `wrangler login`, then run `make deploy`. `make deploy-habits` does the same for the example plugin.

### Deploy from a tag

GitHub Actions can deploy the shell too. Set the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` and the variable `SANDOOK_DOMAIN` on the GitHub repository. For each deploy, raise `version` in `apps/shell/package.json` and commit it to `main`. Then push a tag with the same version:

```sh
git tag shell-v0.2.0
git push origin shell-v0.2.0
```

## Release the SDK

Raise `version` in `packages/sdk/package.json` and commit it to `main`. Then push a tag with the same version:

```sh
git tag sdk-v0.2.0
git push origin sdk-v0.2.0
```

GitHub Actions checks the code and publishes `@sandook/sdk` to npm using trusted publishing, so no npm token is stored.

## Licence

MIT
