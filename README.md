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

## Licence

MIT
