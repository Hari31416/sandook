# Milestone 2

Status: built, 2027-01-01. Open: a check between two real devices on the deployed host.

Build sync: comparing devices, linked devices over WebRTC, and the sync file. The [Sync section of contracts.md](contracts.md#sync) is the specification.

Done when:

- Two devices edit offline, connect, and end up identical. This passes for Notes and the example plugin, with no sync code in either.
- The same two devices end up identical by carrying a sync file each way, with no network.
- A file whose transfer was cut off finishes after reconnecting, without starting over.
- Before the first link, the shell contacts no relay or STUN server.

## Pieces

| # | Piece | Depends on |
|---|---|---|
| 1 | `packages/core`: digests, `sync: false` filter, device names, merging held states, skipping bad states, paused apps, clearing everywhere, remembered moves | |
| 2 | `packages/sync`: messages, comparing, live changes, and an in-memory channel. Simulation against the real core | 1 |
| 3 | File content: pieces, saved segments, resuming, hash check | 2 |
| 4 | Sync file: export, and import through the restore preview | 1 |
| 5 | Links: code, confirmation, link keys, the Trystero channel, one syncing tab | 2 |
| 6 | `apps/shell`: devices screen, network notice, sync status, sync file, the clear-data question | 4, 5 |
| 7 | End-to-end tests with two browser profiles, and a check between two real devices on a deployed host | all |

Pieces 1 to 6 are done. Piece 7 is done except for the check between two real devices.

Pieces 1 and 2 carry the risk, so the simulation has to pass before work on WebRTC starts. Piece 4 can go alongside 2 and 3.

## Rules for the code

- `packages/sync` holds the protocol, the link steps and the transports. It has no storage and does not import core. It defines the `SyncStore` interface it needs, and core implements it.
- Core imports `packages/sync` and offers `core.sync`. The shell still imports only core.
- Only `packages/sync` uses Trystero or `RTCPeerConnection`. Lint enforces it. Both load with `import()` when sync is on.
- The protocol takes its inputs, including time, random values and the channel, so the simulation can control them.
- Everything from a linked device is checked like a restored backup: shape, size and schema.
- The fake core gets a fake `sync`, so the shell tests need no network.

## Tests

**Simulation.** Four devices on the real core, over in-memory channels that deliver late and close at random points. Devices edit, sync in random pairs, and lack apps or run an older version of one. At the end all connect until nothing is sent, and every app must show the same records. It also checks that:

- messages stop, including between devices that hold different schema versions
- a second connection with no edits sends digests only. Between different schema versions, migrated copies cross first, and it falls silent from the fourth
- no `sync: false` record leaves a device that knows the collection
- a paused app's records neither leave nor arrive

**Files.** Cut the connection at random points, close the tab mid-segment, send wrong bytes, send too many, and delete the file on the sender during a transfer.

**Links.** Wrong, expired and reused codes, a second device entering with the same code, a refused confirmation, and unlinking while the other device is offline.

**End to end.** Two browser profiles and a small Nostr relay run by the test. Tests never use public relays. One test records all requests and finds none to a relay or STUN server before the first link.

## To confirm early

1. Trystero connects two Chrome profiles through a local relay with `identity: 'none'`, and its handshake still ties the connection to the room password. **Confirmed**: they connect in 0.1 s, and a third profile with another password does not. A device that leaves is noticed at once, and a closed tab after 10 s.
2. Trystero stays out of the shell's first download, and nothing else it loads writes to storage. **Confirmed**: no IndexedDB, `localStorage` or `sessionStorage`.
3. Computing all digests for 100,000 records is fast enough at startup. **Measured** in Chrome on an M4 Pro: 2.1 s the first time a tab syncs, then 130 ms after a change. Core keeps them in memory and does not store them. The first pass reads 1,000 records at a time, so the shell can respond in between.
4. Pieces of 256 KB with 8 on the way give good speed on a home network. On one computer 25 MB took 0.5 s, and a home network is not measured yet. Trystero puts a transfer together in memory, so pieces must stay small.
5. The deployed host's headers leave relay connections and WebRTC working for the shell, and still blocked in the plugin frame.

Check 5 is **confirmed** on sandook.hari31416.in with two Chrome profiles on one computer, linked through the default relays: found in 2.6 s, in step 1.3 s later. Two devices on different networks are still to be tried.

## Left for later

- QR transfer and the relay that holds changes for a device that is offline: milestone 6.
- `files.watch`: milestone 3, with Scan.
- Choosing which files to download, for devices with little space.
- Choosing which apps each linked device gets.
