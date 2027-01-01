# Sandook

A browser platform for small apps that share files, models and search. Data stays on the device.

Early stage. See [docs/plan.md](docs/plan.md). To make your own app for it, see [Writing a Sandook plugin](docs/plugin-guide.md).

## Setup

Needs Node 26 (see `.node-version`), pnpm 10 or newer, which switches to the pinned version, and [uv](https://docs.astral.sh/uv/) for the git hooks.

```sh
make setup
make check
```

`make help` lists the other commands.

## Deploy

To put your own copy on Cloudflare, copy `.env.example` to `.env`, set your domains, run `wrangler login`, then `make deploy`. `make deploy-habits` does the same for the example plugin.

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

GitHub Actions checks the code and publishes `@sandook/sdk` to npm.

## Licence

MIT
