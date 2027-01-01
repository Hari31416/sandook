# Habits, the example plugin

A habit tracker that runs in Sandook's sandbox. It uses only the public SDK, so it is a starting
point for your own plugin.

| File                   | What is in it                                                            |
| ---------------------- | ------------------------------------------------------------------------ |
| `public/manifest.json` | Name, version, entry file, and the collections with their merge strategy |
| `src/ui.ts`            | The entry: `export default defineUi({ mount })`                          |
| `src/habits.ts`        | Reading and writing records                                              |
| `src/days.ts`          | Days and streaks                                                         |
| `src/screen.ts`        | The screen, in plain DOM                                                 |

## Build

```sh
pnpm --filter @sandook/example-plugin run build
```

`dist/` then holds `manifest.json` and `ui.js`. An entry is one classic script that sets the global
`sandookPlugin`, which is what a Vite library build in `iife` format gives (see `vite.config.ts`).
The sandbox cannot load modules, other files or anything from the network. Inline your CSS and
assets. It also blocks form submission, pop-ups and `alert`, so handle clicks and Enter yourself
instead of a `<form>`.

## Serve

```sh
pnpm --filter @sandook/example-plugin run serve
```

This serves `dist/` at `http://localhost:4180/` with CORS headers. Any server will do if it sends
`Access-Control-Allow-Origin`. A manifest URL has to be https, or http on localhost.

`make deploy-habits` puts it on Cloudflare, at
`https://habits-sandook.hari31416.in/manifest.json`. `public/_headers` sets the CORS header there.

## Install

1. In Sandook, open Settings, then Plugins.
2. Turn on "Allow installing plugins".
3. Enter `https://habits-sandook.hari31416.in/manifest.json`, or
   `http://localhost:4180/manifest.json` for your own build, and press "Check plugin".
4. Check the permissions, then press "Install plugin". This one asks for none.

To ship a new version, raise `version` in the manifest, build, and press "Check for update". The URL
is the plugin's identity: data follows it to a new address only through "Move".
