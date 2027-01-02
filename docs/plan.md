# Sandook: plan

Status: agreed, 2026-12-31. Milestone 0 and [milestone 1](milestone-1.md) are done. [Milestone 2](milestone-2.md) and [milestone 3](milestone-3.md) are done too, except that milestone 3 has not been tried on an 8 GB machine.

Sandook (संदूक) is a trunk where a household keeps its things.

## What it is

A browser platform for small apps that share files, models and search. Everything runs on the device. Other people can add their own apps to it, or fork it.

It is a public portfolio project, and it is built for others to use and extend.

## Decided

| Topic | Decision |
|---|---|
| Audience | Public, usable and extendable by others |
| Browsers | Chrome and Edge first |
| AI | Local models by default. The user's own API key is opt-in and marked as sending data out |
| Sync | Yes: file, WebRTC, QR and an optional relay |
| First flow | Scan a PDF, save it as a note, ask questions about it |
| Name and licence | Sandook, MIT |
| Relay | Self-hosted only at first. A hosted one may come later |
| Approach | Generic platform first. No shortcuts for the first flow |

## Rules

1. The core works with static hosting only. Any server, such as a sync relay, is optional and self-hostable.
2. The shell works offline after the first load. An app works offline once it and its models are downloaded.
3. Nothing leaves the device unless the user turns on a feature that says so.
4. An app costs nothing until it is opened.
5. The user can export everything and delete any app's data or models.
6. New codebase. Copying a piece from an older repo is decided case by case.

## Keeping it generic

- **No app names in core.** `packages/core` never mentions OCR, notes or chat. A lint rule blocks imports from `apps/` into `packages/`.
- **No private doors.** Our own apps use the same SDK as outside ones. If an app needs something missing, it goes in the SDK or the app does without.
- **Three different apps per contract.** Before an SDK part is fixed, write on paper how Notes (small text records), Scan (large files, workers, models) and a habit tracker (many small records, no AI) would use it.
- **An outside plugin early.** One sandboxed plugin runs in milestone 1. It shows whether the SDK really works across the sandbox.
- **Nothing speculative.** A feature enters the SDK when one of those apps needs it. Generic does not mean covering every case we can imagine.

## Parts

| Part | Job |
|---|---|
| Shell | Navigation, launcher, command palette, settings, theme |
| Registry | Reads manifests, loads apps, routes to them, installs and removes plugins |
| Records | Stores the collections each app declares. Apps never open IndexedDB themselves |
| Files | One store in OPFS, addressed by SHA-256, with metadata in records |
| Search | One index, built from what each manifest says is searchable |
| Models | Download, show size, share between apps, delete |
| AI runtime | Runs tasks (`ocr`, `embed`, `generate`) through adapters. One worker per model, one GPU job at a time by default, a separate CPU queue |
| Actions | Apps declare what they accept, which gives "Send to..." between apps |
| Sync | Merges records and moves files between devices |
| Backup | Encrypted export and restore. Same format as file sync |

Core owns storage because sync, backup, search and permissions all need to see the data. It also gives sandboxed plugins storage, which they cannot have on their own.

The SDK itself is described in [contracts.md](contracts.md).

## Plugins

**Internal apps** are packages in this repo. They are trusted and lazy-loaded.

The first three are Notes, PDF tools and Image tools. The last two come from the older `utilities` project, with its PDF and picture code rewritten for the SDK. They keep no records: their list is the files they can reach. Vocab may follow. CineStream, Torrent Search, Game Recorder and TasteVault stay out.

**External plugins** run in an iframe with `sandbox="allow-scripts"`. That gives them an opaque origin with no access to our storage. Every SDK call crosses a message channel, and the shell checks permissions there.

- SDK calls are async and their arguments survive structured clone.
- Permissions are checked for internal apps too.
- Install from a URL. The shell shows the permissions, stores the code locally and pins its hash. An update that wants more permissions asks again.
- A plugin that needs a web service names its host and the reason in the manifest. The frame stays closed, and the shell makes the request.
- A plugin author gets an npm SDK, a starter template, and a dev mode that loads from localhost.
- No marketplace. A plain list of known plugins in the repo is enough at first.

The sandbox spike settled these points:

- **Frame.** A served `frame.html` with its own headers, not `srcdoc`. It needs a strict CSP and `Connection-Allowlist: ()`. The host page also sets `frame-src`.
- **Why both headers.** With CSP alone, data still leaked through frame navigation, download links, preconnect, dns-prefetch and WebRTC. Adding the allowlist header blocked every route tested.
- **Browser floor.** That header needs Chrome or Edge 152. Other browsers ignore it silently, so the shell must test for it before running an untrusted plugin.
- **Logic runs in a worker, UI in the frame.** A looping worker dies when its frame is removed. A loop on the frame's thread keeps a core busy and blocks other plugins until the tab closes.
- **Second origin.** Serve frames for untrusted plugins from a separate site, so one that hangs does not block the rest.
- **AI goes through the host.** Workers inside the sandbox have no WebGPU.
- **Host calls for downloads.** The sandbox blocks them, so the SDK has `files.export`.
- **API shape.** Bulk calls for records, Blob or File for file data. Limit calls in flight and storage, not message rate.

- **Proof before running.** The host checks the frame's headers and tries the allowlist on probe pages. The frame then tests itself before it gets any plugin code. This takes about 0.3 s, so one empty frame that passed its test is kept ready for the next screen. Plugins that ask for frame permissions, and browsers without `moveBefore`, still wait.
- **Offline.** A service worker cannot serve a sandboxed frame, so the frame has a content-hashed URL and the HTTP cache keeps it. Offline, an earlier proof for the same browser version and frame stands in. If the cached frame is gone, the plugin does not run until the device is online again.

**Known gap.** If a server sends the iframe a weaker `Connection-Allowlist` than it sends the host's own request, nothing notices. CSP still applies.

Not tested yet: Edge, and a deployed host. Installing plugins from strangers stays behind a developer setting until those are checked. The host must also answer unknown paths with the app page, and a service worker must cache that page together with its headers.

## Sync

### What the older projects teach

| Project | Approach | Take from it |
|---|---|---|
| CineStream | Pairing code, WebRTC through Trystero, public Nostr relays to introduce devices, QR fallback | Transport that knows nothing about the data. Pairing UX, error messages, QR reply with only the missing changes |
| Phial (habit-tracker) | Encrypted file, last write wins, tombstones | AES-256-GCM backups, distrust of timestamps over 5 minutes ahead, recomputing derived values after a merge |
| QR drop | Animated fountain-coded QR | Works with no shared network. Limited to 5 MB |

Both merge engines have rules written per data type, and CineStream sends a whole snapshot. Neither fits here: we do not know the apps in advance, and files can be large.

### Merge

Each collection declares a strategy in its manifest:

| Strategy | On conflict |
|---|---|
| `latest` | Newest record wins |
| `latest-per-field` | Newest value wins for each field |
| `keep-both` | Both versions stay and the user picks. For text people write |

These are declared, not coded, so core can merge data for an app that is not open, or not installed on that device. Live collaborative editing (CRDT) is out of scope.

- Each record has a UUID, a schema version, a deletion marker, and a hybrid logical clock with a device ID. The clock orders changes even when device clocks disagree slightly.
- `keep-both` needs to know whether two edits were concurrent, so those records also keep what each device has seen.
- A device keeps and passes on records for apps it does not have.
- Records from a newer schema are held until the app is updated.
- Derived data, such as search entries and embeddings, is rebuilt and not synced.
- API keys and models never sync.

### Transfer

Devices first compare what they have, then send only missing records. Files go by hash, in chunks, and resume after a break.

| Transport | Both online | Good for | Limit |
|---|---|---|---|
| File | No | Backup, moving by hand or cloud drive | Manual |
| WebRTC | Yes | Everything, including large files | Some networks block direct connections |
| QR | Same room | Small record changes with no network | No large files |
| Relay | No | Automatic sync | Needs a server |

All four share the merge code. WebRTC is two-way, so devices compare first. The others are one-way. [contracts.md](contracts.md#sync) has the details. The relay is a small mailbox that holds encrypted changes it cannot read. It is new work: the relays in CineStream only introduce devices and carry no data. Self-hosting it on Cloudflare or Docker should both work.

Order: file, WebRTC, QR, relay.

## Data safety

- Ask for persistent storage once the user has saved something, and show whether the browser granted it.
- Eviction clears the whole origin at once, so encrypted backup ships in the first release.
- Web Locks stop two tabs from migrating or writing the same data together.
- Import and sync input is untrusted. Validate against the schema, cap sizes and preview changes before applying a file.

## AI runtime

From the OCR and LLM spike, on an M4 Pro with 24 GB:

- Unload a model by terminating its worker. Disposing it frees only part of the memory.
- Unload when idle. Indra OCR and LFM2.5-230M together held 2 to 3 GB, and reloading from cache takes about 2 s and 0.35 s.
- GPU and CPU jobs get separate queues. Running OCR on the CPU beside the LLM on the GPU cut total time by 40%.
- Track what each model costs in memory, and unload before loading when the budget is short.
- Indra is out. Its licence also covers the text it produces, so a note made from a scan would fall under it. Milestone 3 ships Tesseract as the default and OCRia-nano as an optional download.

Twenty scans in a row do not leak memory with either model, which `make test-models` checks. Not tested yet: an 8 GB machine.

## Stack

pnpm workspace, TypeScript (strict), React, Vite, Tailwind, shadcn, Dexie (inside core), Zod, Vitest, Playwright. Trystero for WebRTC pairing.

The host must allow custom headers per path: COOP and COEP for multi-threaded WASM, CSP and `Connection-Allowlist` for the plugin frame. GitHub Pages cannot set them. Cloudflare can, and `make deploy` puts the shell on the domain set in `.env`. Ours is [sandook.hari31416.in](https://sandook.hari31416.in). Every page is sent with `no-transform`, or Cloudflare adds an analytics script to it.

```text
apps/shell          the host app
apps/<id>           one package per internal app
packages/sdk        published types and client for app authors
packages/core       registry, records, merge, files, search, models, backup
packages/sync       comparing devices, transports
packages/ai         workers and model adapters
packages/ui         shared components
plugins/example     the sandboxed reference plugin
docs/
```

## Milestones

| # | Build | Done when |
|---|---|---|
| 0a | Spike: one OCR model and one small LFM model take turns in one tab | We know memory use and load time on a normal laptop |
| 0b | Spike: a sandboxed plugin reads and writes a record over the message channel | We know the cost per call, and whether WASM and workers run inside the sandbox |
| 0c | Contracts on paper: manifest, records, files, actions, merge | Notes, Scan and a habit tracker can all be described with no special cases |
| 1 | Shell, registry, SDK, records, merge engine, files, encrypted backup, Notes, example plugin | A note survives export, wiped storage and restore. The plugin works with only its granted permissions |
| 2 | Sync: comparing devices, file and WebRTC transport | Two devices edit offline and end up identical. Passes for Notes and the plugin with no app-specific sync code |
| 3 | Model manager, AI runtime, Scan | A scanned PDF becomes a note through "Send to..." |
| 4 | Shared search, Ask, API key option | Scan, save, ask works offline from start to finish |
| 5 | SDK docs, starter template, public release | Someone else builds a plugin from the docs alone |
| 6 | QR and relay | Changes reach a device that was offline when they were made |

Spike code stays on the `spikes` branch and is not merged.
