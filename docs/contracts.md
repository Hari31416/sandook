# SDK contracts

Status: agreed, 2026-12-31. Change it here first, then in code. Covers the manifest, records, files, actions, merge and sync. The [AI](#ai) part is for milestone 3 and covers `ocr` only. `embed` and `generate` get fixed in milestone 4.

Every part was checked against three apps: Notes, Scan and a habit tracker. See [Walkthrough](#walkthrough).

## Ground rules

- An app sees one object, `sdk`. Internal apps and external plugins get the same one.
- Every call is async, and its arguments survive structured clone.
- The core assigns the app's identity. An app never sends its own ID.
- An app reaches its own data without asking. Permissions cover everything else.
- What core must do for an app that is closed or not installed is declared in the manifest, not coded. That covers merging, indexing and validating.

## Manifest

A JSON file. Internal and external apps use the same format.

```ts
interface Manifest {
  manifest: 1
  id: string                    // ^[a-z][a-z0-9-]{1,39}$
  name: string
  version: string               // semver, shown to the user
  sdk: 1
  description?: string
  category?: Category           // where the shell shelves the app
  icon?: string                 // path to an SVG or PNG
  entry: { ui?: string; logic?: string }   // at least one
  permissions?: Permission[]
  network?: NetworkAccess[]     // the hosts it may contact. At most 16
  frame?: { isolated?: boolean; clipboardWrite?: boolean }
  collections?: Record<string, Collection>
  actions?: ActionSpec[]
}

type Category =
  | 'writing' | 'tracking' | 'documents' | 'media' | 'converters' | 'developer' | 'games' | 'learning'

type Permission = 'search.all' | 'ai.ocr' | 'ai.embed' | 'ai.generate'

interface NetworkAccess {
  host: string                  // "api.example.com", exactly
  why: string                   // one line for the user, at most 200 characters
}

interface Collection {
  version: number               // raise only for a breaking change
  schema: JsonSchema
  merge: 'latest' | 'latest-per-field' | 'keep-both'
  sync?: boolean                // default true. false keeps it on this device
  indexes?: string[]            // top-level fields
  search?: { title: string; text?: string[]; route: string }  // route: "/note/{id}"
}

interface ActionSpec {
  id: string
  title: string                 // "New note from text"
  accepts: string[]             // MIME types, "image/*" allowed
  returns?: string[]
}

type JsonSchema = Record<string, unknown>
```

**Identity.** An internal app is known by its `id`. An external plugin is known by its manifest URL, because anyone can claim an `id`. The core stores data under that key, so a plugin from another URL can never open it. Moving a plugin to a new URL needs the user's approval.

**Internal or external is for good.** Nothing moves data between an `id` and a URL, so an app that ships with the shell stays internal, and one that started as a plugin stays a plugin. Ours are internal when they are in the shell's first set, such as Notes and PDF tools. Habits stays a plugin, as the reference for authors. A plugin's author picks where it is served, and should keep that address, since every device has to approve a move.

**Entry.** `ui` runs in the page. `logic` runs in a worker and handles actions and migrations. An app with a screen and no actions needs only `ui`. An internal app's entries are lazy-loaded packages. An external plugin's are single files with pinned hashes. Each is one classic script that sets the global `sandookPlugin`, which is what a Vite library build in `iife` format produces.

**Category.** The shell groups apps by `category`: always in the sidebar, and on the home screen once there are many. It is only a label: it grants nothing and changes nothing in core. The list is closed, so shelves stay few and two plugins cannot spell the same shelf differently. An app without one goes under "Other", and so does one whose category this shell does not know.

**Icon.** Optional. Without one, the shell draws a label from the app's `id`: a colour, a pattern and the first letter of its name. The same `id` always gets the same label.

**Install.** The manifest URL is https, or http on localhost, and its server must send CORS headers. Files sit in the manifest's folder. A redirect to another site is refused. Entry files are at most 10 MB and an icon 256 KB. An offer to install, update or move expires after 10 minutes. A move must keep the same `id`.

**In the sandbox** there are no form submissions, pop-ups, `alert`, downloads or network requests. [`net.fetch`](#network-requests) asks the shell to make a request instead. A `submit` event never fires, so a plugin handles clicks and Enter itself.

**Theme.** `theme.watch` gives CSS variables named `--sandook-*`, such as `--sandook-bg`, `--sandook-surface`, `--sandook-text`, `--sandook-text-muted`, `--sandook-border`, `--sandook-accent`, `--sandook-danger`, `--sandook-focus`, `--sandook-radius` and `--sandook-font-sans`. They follow the light or dark theme and the paint the user picked for the trunk, and `watch` fires when either changes. So the accent can be any hue, and an app should not put a fixed colour beside it. Plugins depend on these names, so renaming one is a breaking change.

**Files between apps.** An app can send, and an action can return, only files it can reach itself. A file ID alone gives no access.

**Schemas** use a small part of JSON Schema: objects, arrays, strings, numbers, integers, booleans, `null`, `enum`, `anyOf`, lengths and ranges. No `$ref`, and no `pattern`, because a hostile regular expression can hang the core. A record is always an object.

Authors can write Zod and generate the JSON, so two things Zod emits are accepted: lists of types and `const`. `additionalProperties: false` is accepted but ignored, because core keeps fields it does not know. `z.record`, discriminated unions and `.default()` produce keywords outside the subset and are refused.

**Limits.** A manifest is at most 64 KB, and a schema at most 16 levels deep. Collection names and action IDs start with a lowercase letter and use letters, digits and `-`. File paths are relative to the manifest. A search route must contain `{id}`.

**Newer manifests.** A shell ignores top-level keys and categories it does not know, so an app can use a later addition and still install on an older shell. It drops them from the stored manifest and names them in the install dialog, which also shows an author a typing mistake. They count from the app's next update, once the shell knows them. Everything else unknown is refused: permissions, merge strategies, and keys inside `entry`, `frame`, a collection or an action. Ignoring those could lose data or hide what an app asks for. So a new top-level key must be safe to ignore, and one that is not raises `manifest`.

**Network.** An app names each host it contacts and says why. The install dialog shows both, and says that the reason is the author's. An update marks the hosts that are new or have another reason. A host is an exact name in lower case, without a scheme, port, path or wildcard. IP addresses and names without a dot are refused. An international name is written in its `xn--` form, so it cannot pass for another. What an app may do with them is under [Network requests](#network-requests).

## Entry points

```ts
interface UiEntry { mount(root: HTMLElement, sdk: Sdk): void | (() => void) }

interface LogicEntry {
  actions?: Record<string, (input: Item[], ctx: ActionContext) => Promise<ActionResult>>
  migrations?: Record<string, Record<number, (data: Json) => Json>>  // collection, target version
}

interface Sdk {
  records: Records
  files: Files
  actions: Actions
  search: { query(text: string, options?: { limit?: number; all?: boolean }): Promise<Hit[]> }
  route: { current(): Promise<string>; go(path: string): Promise<void>; watch(fn: (path: string) => void): Stop }
  theme: { watch(fn: (tokens: Record<string, string>) => void): Stop }
  net: Net
  ai: Ai
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Stop = () => void
interface Hit { title: string; snippet: string; app: string; route: string; score: number }
```

Callbacks stay on the app's side. The SDK client turns them into messages.

`search.query` covers the app's own entries. `all: true` needs `search.all`.

## Records

```ts
interface Records {
  get<T>(collection: string, id: string): Promise<Rec<T> | undefined>
  list<T>(collection: string, query?: Query): Promise<{ items: Rec<T>[]; next?: string }>
  put<T>(collection: string, id: string, data: T,
    options?: { base?: string; stale?: 'fail' | 'keep-both' }): Promise<Rec<T>>
  update<T>(collection: string, id: string, fields: Partial<T>): Promise<Rec<T>>
  delete(collection: string, id: string, options?: { base?: string }): Promise<void>
  batch(writes: Write[]): Promise<void>
  versions<T>(collection: string, id: string): Promise<{ base: string; items: Rec<T>[] }>
  watch(collection: string, fn: (changedIds: string[]) => void): Stop
}

interface Rec<T> {
  id: string
  data: T
  updatedAt: number
  base: string        // opaque. Says which state the app has seen
  conflict: boolean   // keep-both only: other versions exist
}

interface Query {
  index?: string; equals?: Json; from?: Json; to?: Json
  order?: 'asc' | 'desc'; limit?: number; cursor?: string
}

type Write =
  | { op: 'put'; collection: string; id: string; data: Json; base?: string; stale?: 'fail' | 'keep-both' }
  | { op: 'update'; collection: string; id: string; fields: Record<string, Json> }
  | { op: 'delete'; collection: string; id: string; base?: string }
```

**IDs.** Use `crypto.randomUUID()` for things a person creates. Use a natural key when two devices could create the same thing, such as `<habit>:2026-12-31`. Both devices then write the same record and it merges. Phial's merge needed special code for this case.

**`base`.** If given, the write fails with `stale` when the record changed since it was read. `keep-both` collections require it for any existing record, so a second tab cannot silently replace text.

The `base` from `get` covers only the version it returned. The one from `versions` covers them all.

**`stale: 'keep-both'`** is for text a person is typing, in a `keep-both` collection. A put whose `base` is out of date is then stored beside the versions it has not seen, and replaces only those its `base` covers. So two tabs behave like two devices: both edits are kept, and the record is in conflict until someone settles it. If the record was deleted meanwhile, the edit survives. Without the option the put fails with `stale`, and other collections refuse the option.

The next save must use the `base` the last one returned, so saves of one record run one at a time. A save started earlier has not seen the one before it, and adds a version. `batch` returns no `base`, so typed text is saved with `put`.

**`update`** changes top-level fields. It is refused on `keep-both`.

**`batch`** is all or nothing on this device, across the app's own collections. Sync does not keep that grouping: another device can briefly see part of a batch.

**Counters.** Two devices adding 1 to the same number lose one of them. Store each event as a record and add them up.

**Missing fields.** `list` with an `index` leaves out records that do not have that field.

**`watch`** also fires for changes that arrive by sync or from another tab.

## Files

A file never changes. Editing one makes a new file. That makes sync, deduplication and caching simple.

```ts
interface Files {
  create(data: Blob, info: { name: string }): Promise<FileInfo>
  info(id: string): Promise<FileInfo | undefined>
  read(id: string): Promise<Blob>
  list(): Promise<FileInfo[]>
  remove(id: string): Promise<void>
  pick(options?: { accept?: string[]; multiple?: boolean }): Promise<FileInfo[]>
  export(id: string): Promise<void>
  watch(fn: (changedIds: string[]) => void): Stop
}

interface FileInfo {
  id: string; name: string; mime: string; size: number
  createdAt: number
  here: boolean       // false: another device has the content, this one does not yet
}
```

**Access.** An app sees a file only if it created it, the user picked it for the app, or an action delivered it. There is no "read all files" permission. Access syncs with the file, so a record pointing to a file works on every device.

**`remove`** ends this app's access and does not erase the file, since another app may use it. Files that no app can reach show up in storage settings, where the user clears them.

**`watch`** fires when the app gains or loses a file, and when content arrives from another device, so `here` may have changed.

**Storage.** Content is stored once per SHA-256. The hash is not shown to apps, because it would reveal whether the user already has a known file. For the same reason `create` never reports a duplicate.

**`pick` and `export`** open the shell's dialogs, because the sandbox blocks downloads.

## Actions

```ts
interface Actions {
  send(items: Item[]): Promise<ActionResult | undefined>   // undefined: the user cancelled
}

type Item =
  | { kind: 'text'; mime: string; text: string }
  | { kind: 'file'; mime: string; fileId: string }

interface ActionContext {
  sdk: Sdk
  signal: AbortSignal
  progress(done: number, total?: number): void
}

interface ActionResult { items?: Item[]; open?: string }   // open: a route in the target app
```

- `send` shows the apps that accept every item, and the user picks one. The sender cannot name a target, so no permission is needed.
- The shell also offers matching actions for files opened or dropped on it, and in the command palette.
- Delivering a file gives the target access to it. A returned file gives the sender access.
- If `open` is set, the shell goes to that route. Otherwise the user stays where they are.
- An action is not repeated if it fails part way. It should write its records in one `batch` at the end.

## Network requests

```ts
interface Net {
  fetch(url: string, options?: NetRequest): Promise<NetResponse>
}

interface NetRequest {
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'   // default GET
  headers?: Record<string, string>
  body?: string | Blob
}

interface NetResponse {
  status: number                     // a 404 or 500 is an answer, not an error
  headers: Record<string, string>    // names in lower case. Only those the service exposes
  body: Blob
}
```

The sandbox stays closed. Core makes the request from the shell's page, after checking the address against the manifest the user approved. Opening the frame instead would need headers for each plugin, and the proof that the frame holds would no longer be the same for all.

- **Address.** `https` on the usual port, to a host in the manifest. Anything else fails with `denied`.
- **Redirects** are refused, even to another listed host, because the browser does not say where they lead.
- **Nothing extra is sent:** no cookies and no referrer. The service sees the user's IP address and the shell's address as the `Origin`. Nothing is cached.
- **CORS applies.** The service must allow the shell's address. There is no proxy, because it would see everything.
- **Errors.** `network` means there was no answer the app may read: the device is offline, the service is down, it redirects, or it does not allow the shell. The browser does not say which.
- **Older shells** ignore `network` in the manifest and install the app. Every `net.fetch` then fails with `unsupported`, so an app should still open without its services.
- A request that has started is not taken back when the app closes.

**What the user approves.** An app can send a listed host anything it can read. With `search.all` that includes results from other apps, and the dialog says so. An app can also download code and run it in its sandbox, so a pinned hash covers only what was installed.

An API key belongs in a `sync: false` collection. Otherwise it goes to every linked device. A backup holds it either way.

Streaming answers and WebSockets are not supported.

## Merge

Every write gets a **clock**: time in milliseconds, a counter and the device ID, compared in that order. A device always moves its clock past any it has seen. Two writes never share one.

| Strategy | Stored state | Merge |
|---|---|---|
| `latest` | clock, and data or "deleted" | Higher clock wins. A delete is a write like any other |
| `latest-per-field` | life, deleted, and per field a value and clock | Higher life wins whole. Same life: a delete wins, else each field's higher clock wins. Removing a field leaves a marker with its own clock |
| `keep-both` | a set of versions, and per device the highest version number seen | Keep a version if both sides have it, or if the other side has not seen it |

**Life** is the clock of the write that created the record. Writing to a deleted record starts a new life. The simpler design, comparing each field with the time of the delete, does not work: devices that sync in a different order can end up with different data.

What users will notice:

- `latest-per-field`: if one device deletes a record while another edits it, the delete wins, even if the edit was later.
- `latest-per-field`: if two devices each create the same ID while offline, the later one wins whole. After their first sync, fields merge.
- `keep-both`: an edit survives a delete on another device. The app gets the newest version, with `conflict: true`. Writing with the `base` from `versions()` settles it.
- The shell lists every record in conflict and links to it, in case an app ignores the flag.

**Checked by simulation:** 20,000 random runs per strategy, with four devices editing offline and syncing in random order. All three gave the same result in any order. The simpler per-field design failed in about 7% of runs. The real engine needs the same test.

### Rules around the merge

- **Wrong clocks.** Changes stamped more than 5 minutes ahead are held, and the user is told which device's clock is off. The shell shows the device's [name](#device-names), or a short device ID if it has none. They apply once the time passes. Dropping them would leave devices different for good.
- **Device ID.** A new one is made whenever storage is new, including after a restore. Reusing one would make new versions look already seen.
- **Restore** merges by default. "Replace" wipes this device first, but a later sync brings back newer data from other devices, and the dialog says so.
- **Deletion markers** are kept. Removing them would let a device that was away for months bring deleted records back.
- **Apps not installed** still have their records stored, merged and passed on. Held records are passed on too.
- **Only states of the same schema version merge.** A device without the app keeps one state per version, because it cannot migrate them. A device with the app migrates each to its own version, then merges. Merging across versions would lose edits and could depend on the order of syncing.
- **Validation.** Sync input is checked against the schema when the app is installed. A record that fails is held and shown, not dropped.

### Schema changes

Adding an optional field needs no new version. Core keeps fields it does not know, so an old app cannot erase what a newer one wrote.

A breaking change raises `version` and adds a migration.

- A migration takes old data and returns new data. It must give the same output everywhere: no clock, no random values, no SDK calls.
- It does not change any clock.
- After a rename, the new field takes the record's highest clock. If two devices edited different fields before migrating, one edit can lose. Prefer adding fields.
- Records from a newer version are held until this device updates the app.
- A plugin's migration runs in the sandbox on lists of up to 500 records. When a list fails, it is halved to find the bad record, and core gives up after 50 in one collection.
- The old records stay until the whole migration succeeds. If one fails, the app does not open and nothing changes. Records that this device never validated, such as ones restored before the app was installed, are held instead, so one bad record in a backup cannot lock the app.
- Changing `merge` counts as a breaking change, and is best avoided. Edits made on the old version at the same time as the update can lose, or show up as a conflict.

## Sync

Status: agreed, 2027-01-01. For [milestone 2](milestone-2.md).

Apps do nothing to sync. They already declare `merge` and `sync`, and `watch` reports what arrives. This section is for core, `packages/sync` and the shell, and adds no SDK calls.

Two ways to sync share the merge code:

- **Linked devices** talk while both have Sandook open. Each finds out what the other lacks and sends it.
- **A sync file** carries everything one way. Nobody answers, so nothing can be compared first.

### What syncs

| Syncs | Stays on the device |
|---|---|
| Records, deletion markers and held records | Collections with `sync: false` |
| The file list and each app's access | Installed plugins and their code |
| Content of files that some app can reach | Models, API keys, settings, links |
| Device names, [websites](#websites) | Search entries and indexes, which are rebuilt |

- Records of an app that is not installed are stored and passed on. The shell lists the app and offers to install it.
- The sender leaves out `sync: false` collections, and the receiver drops them if they come anyway. A device that never had the app cannot know which these are. It can pass one on if it got it from a backup, and the receiver then drops it.
- Core accepts only its own known collections under `@core`. Any other key starting with `@` is refused.
- A plugin's storage limit does not apply to what arrives by sync, or devices would end up different. It still applies to the plugin's next write.

**Identical** means that every app shows the same records on both devices, once both have the same app versions, no app is paused and nothing is held. What is stored can differ: a device without the app keeps older schema versions that a device with it has already migrated.

### Device names

Core keeps a collection `devices` under `@core`: the device ID as the record ID, `{ name }` as the data, merged with `latest`. It syncs like any other, so a device can name one it is not linked to, such as the one whose clock is off. The first name is a guess, such as "Chrome on macOS", and the user can change it.

### Websites

A tool that already runs at its own address needs no plugin to be in the trunk. The user adds its address, and the shell shows it beside the apps, in the same categories, and opens it in a new tab.

A website is not an app. It has no manifest, records, files, actions or permissions, and it never learns that Sandook lists it: the shell opens it with `noopener noreferrer` and never contacts it, not even for an icon.

Core keeps them in a collection `websites` under `@core`, merged with `latest`, so backup and sync carry them. A device with an older version refuses the collection until it is updated.

```ts
interface Website {
  id: string
  name: string               // 1 to 60 characters
  url: string                // http or https
  category?: Category
  icon?: string              // a PNG or SVG data URL, at most 64 KB
}

interface Core {
  // ...
  websites: {
    list(): Promise<Website[]>                                       // by name
    save(site: Omit<Website, 'id'> & { id?: string }): Promise<string>  // without `id`, a new one
    remove(id: string): Promise<void>                                // on every synced device
  }
}
```

- `save` rejects with `invalid` and a message for the user. `list` checks each record the same way and leaves out a bad one, because it may come from another device. It drops a category this version does not know.
- `CoreTopic` gets `'websites'`.
- `/settings/websites#name=...&url=...&category=...&icon=...` opens the form filled in. Nothing is saved until the user says so. The values come after "#", which browsers do not send to the server.
- The shell shrinks a chosen picture to a PNG of 128 by 128.

### Links

Devices link in pairs. Each pair has its own random 32-byte **link key**, so unlinking one device does not affect the others. Changes pass through: if A is linked to B and C, B's edits reach C through A. B and C can also be linked directly, which helps when A is often off.

A link is stored in the `local` table with its key, its relays and the other device's name. It survives a restore that replaces the data, is erased by a wipe, and is never written to a backup or a sync file.

A linked device is trusted with everything that syncs. There is no read-only link and no choice of apps for each device.

**Making a link**

1. Device A shows a code: 80 random bits as 16 characters, in groups of four, without letters that look alike. It is also a QR code of the address of the shell's sync settings, with the code after `#`, which browsers do not send to the server. Opening that address fills in the code and links nothing until the user says so.
2. The user enters it on device B. Both meet in a room whose name and password are derived from the code.
3. A shows B's name and asks the user to confirm. Without this, anyone who saw the code could take the data.
4. A makes the link key and sends it to B. Both store the link, leave the room, and meet again in the link's own room.

The code works once and for 10 minutes. The device that enters it gives up after a minute if no other is there. If a second device enters the room before step 4, both are refused and A makes a new code. Before the first link, the shell says that both devices will hold everything from both.

**Why 80 bits.** Relays see a plain hash of the room name, so a short code could be found by trying them all.

A new link with a device that is already linked replaces the old one.

**Unlinking** deletes the key here, and tells the other device if it is connected. The data already there stays there, and the shell says so.

### Network

Sync is off until the user makes the first link, and a switch turns it off again. No relay or STUN server is contacted before that, and the code for it is not downloaded.

Devices find each other through public Nostr relays, using Trystero. The notice before the first link says what this reveals:

- **Relays** see both devices' IP addresses, when each is online, and that the two belong together. They cannot read the connection details they pass on, and no records or files go through them.
- **The STUN server** sees the IP address of each device. The default is Cloudflare's alone. Trystero's own default adds Google's.
- **The data** goes straight between the devices, encrypted by WebRTC.

The user can give their own relay, STUN and TURN addresses before making a code. Both devices need the same relays, so they are stored with the link and are part of the QR code. Someone typing the code enters them by hand. Changing relays means linking again.

Trystero is pinned to an exact version and used only for the connection. It runs with `identity: 'none'`, because its default keeps a key in IndexedDB outside core. The room name and password come from the link key, or the code, through HKDF-SHA-256 with a different label for each.

**Keys and checks.** Trystero encrypts the connection details with the room password, including the fingerprint that WebRTC checks. A relay that does not know the password cannot put itself in between.

**When it runs.** While a Sandook tab is open. Browsers give no dependable way to sync in the background. With several tabs, one holds a Web Lock and does the syncing, and another takes over when it closes.

### The exchange

Linked devices use a `Channel`. The WebRTC transport provides one, and so does an in-memory transport for tests.

```ts
interface Channel {
  send(message: Message, bytes?: Uint8Array): Promise<void>   // in order; resolves when there is room for more
  onMessage(fn: (message: Message, bytes?: Uint8Array) => void): Stop
  onClose(fn: () => void): Stop
  close(): void
}

type Message =
  | { t: 'hello'; protocol: 1; device: string; name: string; apps: Record<string, string> }   // names to show
  | { t: 'collections'; round: number; list: { app: string; collection: string; digest: string }[] }
  | { t: 'buckets'; app: string; collection: string; digests: string[] }                      // always 256
  | { t: 'records'; app: string; collection: string; bucket: number; list: [id: string, digest: string][] }
  | { t: 'states'; states: RecordState[] }
  | { t: 'end'; round: number; step: 'buckets' | 'records' | 'states' }   // that was all of them
  | { t: 'applied'; count: number }        // states messages stored so far
  | { t: 'want'; hash: string; at: number }    // one piece
  | { t: 'piece'; hash: string; at: number }   // with bytes
  | { t: 'gone'; hash: string }
  | { t: 'have'; hash: string }                // it arrived here since
  | { t: 'bye'; reason: 'unlinked' | 'protocol' }
```

**Comparing.** Both sides run the same steps at the same time:

1. Send one digest for each collection.
2. For each collection that differs, send the digests of its 256 buckets.
3. For each bucket where the other side has something different, send the ID and digest of every record here. This asks for the rest.
4. Answer with the states of each record the other side lacks or has with another digest.

The `end` messages tell each side when a step is complete. Either side can start another round later, such as when an app is no longer paused. The other joins in by sending its own list.

Both sides send their copy of a record that differs. Merging gives the same result in any order, so nobody has to decide who is right.

- A record's bucket is the first byte of the SHA-256 of its ID.
- A record's digest is the first 16 bytes of the SHA-256 of its ID and all its states, held ones included, in canonical JSON. Bucket and collection digests are made the same way from the sorted list below them.
- Clocks alone are not enough for a digest: a migration changes the data and keeps the clock.
- Digests are derived data. Core may store them, and they never sync on their own.

**Buckets that stay different.** Two devices can hold different states for good reasons, such as different app versions. Each link remembers the pair of bucket digests, its own and the other's, once everything in them was sent and applied. The same pair is not exchanged again. Any change on either side makes a new pair.

**Live changes.** Each side starts listening for changes before it computes digests, so an edit made during the exchange is not missed. Changed records are sent within a second. What arrives from one device is passed to the others only if it changed what is stored here, and is not sent back to its source. So messages die out.

**Applying.** Each `states` message is one transaction, through the same code as restore, and is answered with `applied` once stored. At most 4 may be waiting for that. The shell shows "up to date" only when both sides have confirmed everything.

- A state with a broken shape is skipped and counted, and the shell shows the count. A restore refuses the whole file instead. One bad record must not block a link for good.
- Held states of one record, held for the same reason (`newer-version` or `invalid`) and of the same schema version, are merged into one. Otherwise every edit from a newer device would add another.
- If storage is full, sync stops and says so. What was stored before stays.

**Two connections of one link.** A new one replaces the old once the other side has said hello. Until then it may be with a tab of this device that is about to leave.

**Retries.** After a failure the device leaves the room, which tells the other one, and joins again after 10 seconds, doubling up to 10 minutes. When the other device just left, the room stays open for it.

**Interruptions.** Nothing is resumed for records: the next connection compares again, and what has arrived no longer differs.

**Copied profiles.** Two devices with the same device ID do not sync, because their edits cannot be told apart. This happens when a browser profile is copied. The shell says so.

**Broken messages.** A known message that is malformed ends the connection.

**Versions.** If `protocol` differs, the device with the higher number says which one needs an update. New optional keys do not raise it, and unknown message types are ignored.

### File content

Records arrive first, so an app can see a file with `here: false` before its content is here. The receiver then asks for what it lacks, smallest file first.

- It asks only for content that some app can reach. Files waiting to be deleted are not copied.
- `want` asks for one piece of 256 KB, and gets one answer. The receiver asks for at most 8 ahead of what it has saved, and gets one file at a time.
- A device that finishes a file tells the others with `have`, in case it said `gone` before.
- The sender answers only for content that a synced file record refers to. It sends `gone` if it no longer has it, and the receiver tries the next linked device.
- Received pieces are saved in closed segments of 16 MB, outside `tmp/`, which is cleared at startup. A break loses at most one segment, and another device can continue the file.
- The whole file is checked against its SHA-256 before it joins the store. If it does not match, or runs past the size in its record, it is thrown away and asked for once more. After that the shell reports it.
- Unfinished content is deleted once no record refers to it.

An app is not told when content arrives: `watch` covers records, and the record has not changed. An app that needs to know uses [`files.watch`](#files), as Scan does.

### Sync file

An encrypted file in the same format as a backup, with the same passphrase rules. It differs in what it holds: no `sync: false` collections, no plugins, and content only if the user wants it. Its `meta` entry has `kind: 'sync'`, and a backup's has none.

- Importing always merges. There is no "replace", and the user sees the same preview as for a restore.
- It needs no link and no network. Carrying a file each way makes two devices identical.
- It always holds everything, because the sender cannot know what the other device has.
- If it has no content, files show `here: false` until a link or another file brings them.

### Clearing data

Clearing an app's data removes its records without leaving deletion markers, so the next sync would bring them back. Once a device has a link, the shell asks which the user means:

- **On this device.** The data goes, and the app is **paused** here: this device neither sends nor takes its records, or content only it can reach. Turning sync back on for the app brings the data back.
- **On every device.** Refused while the app is paused here: what was cleared only here has no record left to mark as deleted. Core writes a deletion marker for each record and ends the app's access to its files. Edits that another device made meanwhile follow the merge rules, so a `keep-both` edit survives. Changes held because their clock is ahead are only dropped here, and can come back.

Without a link, clearing works as before and pauses nothing. Importing a sync file or a backup ignores pausing, since the user asked for that data.

Removing a plugin along with its data asks the same question.

### Plugins that move

A move changes the key a plugin's data is stored under, on one device. Each device's user approves the move there. Until then the other device still sends records under the old key.

A device that moved a plugin remembers it, and files incoming records and file access for the old key under the new one. The same goes for a sync file, but not for a backup, which brings the old plugin back with its data. The devices become identical once the move is approved on both.

### What the shell calls

```ts
interface Core {
  // ...
  sync: {
    status(): Promise<SyncStatus>
    setEnabled(enabled: boolean): Promise<void>
    setDeviceName(name: string): Promise<void>
    setPaused(app: AppKey, paused: boolean): Promise<void>
    /** Device A. The code is ready at once. `confirm` is called when device B enters it. */
    offerLink(options: { network?: NetworkOptions; signal: AbortSignal;
      confirm(device: { name: string }): Promise<boolean> }): Promise<LinkOffer>
    /** Device B. */
    acceptLink(code: string, options: { network?: NetworkOptions; signal: AbortSignal }): Promise<LinkInfo>
    unlink(id: string): Promise<void>
    exportFile(passphrase: string, options: { content: boolean }): Promise<Blob>
  }
}

interface LinkOffer { code: string; expiresAt: number; done: Promise<LinkInfo> }   // the shell makes the address
interface NetworkOptions { relays?: string[]; iceServers?: { urls: string; username?: string; credential?: string }[] }
interface LinkInfo { id: string; name: string; lastSynced?: number; received?: Received }
interface Received { at: number; apps: { app: AppKey; name: string; added: number; changed: number; removed: number }[] }

interface SyncStatus {
  enabled: boolean
  device: { id: string; name: string }
  paused: AppKey[]
  links: (LinkInfo & {
    state: 'offline' | 'connecting' | 'comparing' | 'sending' | 'up-to-date' | 'failed'
    reason?: 'relays' | 'blocked' | 'update-here' | 'update-there' | 'same-device' | 'quota' | 'error'
    waiting: number        // records
    skipped: number
  })[]
  files: { waiting: number; bytes: number; broken: number }   // content still to come
}
```

- `backup.preview` and `backup.restore` also read sync files. `RestorePreview` gets a `kind`, and a sync file refuses `replace`.
- `apps.clearData` and `plugins.remove` take `everywhere?: boolean`.
- `CoreTopic` gets `'sync'`.
- `received` counts the records that arrived over a link and changed something here. The counts add up while the devices stay connected, and the first change of a new connection starts them again, so connecting with nothing new keeps the last ones. They are stored with the link and never sync. Core's own collections and file content are not counted, and a change that passed through a linked device counts as coming from that device.
- `enabled` is false until the first link. Making a link turns sync on.
- Linking fails with an `SdkError` whose message is for the user, or with `cancelled`. Addresses are checked before anything is contacted: relays start with `wss://`, or `ws://` on this computer.
- Storage usage shows the name other devices gave for an app that is not installed here.
- `blocked` means the devices found each other but could not connect, which some networks cause. The shell suggests the same Wi-Fi, a TURN server or a sync file.
- After the first link, core asks for persistent storage.

## Errors and limits

Failed calls throw `SdkError` with a `code`: `denied`, `invalid`, `not-found`, `stale`, `not-here`, `quota`, `cancelled`, `unsupported`, `network` or `internal`. Messages to plugins never include core's raw error text.

Starting limits, to revisit with real use:

| Limit | Value |
|---|---|
| One record, or one text item | 1 MB. Larger content goes in a file |
| `batch` | 1,000 writes |
| `list` page | 1,000 records |
| One file | 200 MB for plugins |
| Calls in flight per app | 64, then they queue |
| Storage per plugin | 100 MB, then the user is asked, and again every 100 MB |
| Calls waiting per plugin | 1,000, then `quota` |
| `net.fetch` | 50 MB each way, 2 minutes, then `cancelled` |
| `net.fetch` calls per app | 6 at once and 26 waiting, then `quota` |
| Plugin action | 5 minutes, then `cancelled`. Time spent waiting for `ai` does not count |
| `ai` calls per app | 4 running or waiting, then `quota` |
| `ai.ocr` | 500 pages, then `invalid` |
| Plugin migration step | 30 seconds, then `cancelled` |
| One `states` message | 500 records or 1 MB. One larger record goes alone |
| One message received | 64 MB, then the link is dropped |
| Link code | 10 minutes, one use |

The core cannot stop a plugin from posting a huge message. It can only reject it after it arrives.

**SDK version.** New methods do not raise `sdk`. Breaking changes do, and core supports the current version and the one before.

## AI

Status: agreed, 2027-01-02. For [milestone 3](milestone-3.md).

Apps ask for a task, not a model. The user picks the model in the shell. Everything runs on the device.

```ts
interface Ai {
  ocr(fileId: string, options?: OcrOptions): Promise<OcrResult>
}

interface OcrOptions {
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void   // pages
}

interface OcrResult {
  pages: OcrPage[]                   // in order, one for each page of the file
  model: string                      // a name to show, such as "Tesseract"
}

interface OcrPage {
  markdown: string                   // empty for a blank page
  source: 'text' | 'ocr' | 'failed'  // text: taken from the PDF itself
}
```

- **Permission.** `ocr` needs `ai.ocr`. Without it the call fails with `denied`, for internal apps too.
- **Input** is a PDF or an image that the app can reach. `not-here` means the content is still on another device. Another type, a damaged file or a locked PDF fails with `invalid` and a message for the user.
- **Text that is already there.** A PDF page with usable text is not read again, and has `source: 'text'`. The model reads the pages that are pictures. It also reads a page whose own text is in Devanagari or a related script, because LiteParse puts spaces inside those words.
- **Pages on their side or head** are turned before they are read.
- **One bad page** does not fail the file. It comes back as `failed` with no text, and the app says which page it was.
- **Same result, not the same text.** Two models, or two versions of one, can read a page differently. An app stores the text and does not read the file again to get it back.
- **Older shells** have no `ai`, so `sdk.ai` is undefined there. A plugin that should also run on them checks for it.

**Across the sandbox**, the SDK client keeps `signal` and `onProgress` on the app's side. It sends a `cancel` message with the ID of the call, and the host sends `progress` messages with that ID. An app that closes cancels its calls.

### When no model is ready

The first call of a task opens a dialog in the shell. It shows the models for the task with their size, where they are downloaded from, and their licence. The call waits while the model downloads. If the user closes the dialog, it fails with `cancelled`.

The choice is kept for each task and applies to every app. It is stored in the `local` table, so it never syncs. The first model that is downloaded becomes the choice. If the chosen one is deleted or out of date, another that is ready takes its place.

### Models

A **model** is a list of files and the code that runs them. The list is part of the shell's build, and apps cannot add to it.

```ts
interface ModelInfo {
  id: string
  name: string
  task: 'ocr'
  description: string                // what it is good and bad at
  licence: { name: string; url: string; accept?: string }   // accept: what the user has to agree to first
  source: string                     // the host the files come from, to show
  parts: { id: string; name: string; bytes: number; required: boolean; suggested?: boolean }[]   // such as languages
}
```

- **Files** are pinned by address, size and SHA-256. The address names a fixed version, never a branch.
- **Storage.** Core keeps them in OPFS under `models/blobs/<sha256>`, apart from the files of apps. Two models that need the same file share it.
- **Checking.** A file is checked when it is downloaded, and joins the store only if it matches. A file that arrives broken is thrown away and fetched once more, then the download fails.
- **Resuming.** Files that are complete stay after a break, such as a lost connection or a closed tab. A file that was cut off starts again. If the user cancels, everything from that download goes.
- **Nothing is contacted** before the user starts a download. The host then sees the user's IP address and which model they want, and the dialog names it.
- **Licences.** If `accept` is set, the download starts only after the user agrees to it. Core stores which licence text was accepted, and asks again if it changes.
- **Deleting** a model stops what it is running and removes the files that no other model needs.
- **Updates.** A new version of the shell can pin newer files. The model is then `outdated` and is not used until the user downloads it again, which fetches only the files that changed.
- **Never in** a backup, a sync file or a sync.

The models of milestone 3:

| | Tesseract | OCRia-nano |
|---|---|---|
| Role | The default | Optional |
| Good at | Printed English and Hindi | Layout, tables and many scripts |
| Weak at | Tables, maths, handwriting | Maths |
| Download | English 4 MB, Hindi 1 MB | 44 MB with Latin and Hindi scripts, 55 MB with all |
| From | GitHub | Hugging Face |
| Licence | Apache-2.0 | OCRia-nano Model License, which the user has to accept |

The OCRia licence does not allow work for an organisation with more than $2M in revenue or funding, or use in a product that competes with LlamaIndex. The dialog says so in plain words and links to the full text. Indra is left out, because its licence also covers the text it produces.

### Running

- **One worker for each loaded model.** Unloading ends the worker, because that is the only thing that frees all its memory.
- **One job at a time** on the CPU, in the order the calls came. Milestone 4 adds a separate queue for the GPU.
- **Unloading when idle.** After 2 minutes without a job, and at once if another model has to load.
- **Cancelling** ends the worker if the job has started, since the code inside cannot be interrupted. The next job loads the model again.
- **One page at a time.** Pages are read in turn and each result leaves the worker at once, so a long file does not fill its memory.
- **Crashes.** If the worker dies or runs out of memory, that page is marked `failed` and the next one starts in a new worker. Two in a row end the job with `internal`.
- **Tabs.** Each tab has its own workers. A tab holds a Web Lock while it has a model in memory, so two tabs do not load two. A tab that waits tells the others, and the one with the lock lets go as soon as it has no job.
- **Without a network.** The code that reads files comes from the shell's address with the first model download, and stays in memory while the tab is open. So reading works offline after that, also when the model has been unloaded. If the shell is opened again later, the code is fetched at the first read, and that read fails with `network` when offline. The service worker of milestone 4 removes this limit.
- **A hidden tab** goes on, but the browser may slow it down.

### What the shell calls

```ts
interface Core {
  // ...
  models: {
    list(): Promise<ModelState[]>
    /** `acceptLicence` is needed when the model has `licence.accept`. */
    download(id: string, options: { parts: string[]; acceptLicence?: boolean; signal?: AbortSignal;
      onProgress?: (done: number, total: number) => void }): Promise<void>
    remove(id: string, parts?: string[]): Promise<void>
    choose(task: 'ocr', id: string): Promise<void>
  }
}

interface ModelState extends ModelInfo {
  status: 'none' | 'downloading' | 'ready' | 'outdated'
  downloaded: string[]               // parts
  bytes: number                      // on this device, including an unfinished download
  chosen: boolean
  loaded: boolean
}

interface ShellHooks {
  // ...
  /** No model is ready for the task. Resolves once one is, or to false if the user closed it. */
  needModel(request: { app: AppKey; task: 'ocr'; signal: AbortSignal }): Promise<boolean>
}
```

- The `signal` of `needModel` aborts when no app waits for the model any more, and the dialog closes. Calls that come while the dialog is open share it.
- `CoreTopic` gets `'models'`.
- `StorageUsage` gets `modelBytes`.

### Left for milestone 4 (sketch only)

```ts
interface Ai {
  // ...
  embed(texts: string[]): Promise<Float32Array[]>
  generate(messages: { role: 'system' | 'user' | 'assistant'; text: string }[],
    options?: { signal?: AbortSignal; onText?: (delta: string) => void }): Promise<{ text: string }>
}
```

With an API key, the shell asks before it sends each app's data out for the first time.

## Walkthrough

### Notes

```json
{
  "manifest": 1, "id": "notes", "name": "Notes", "version": "0.1.0", "sdk": 1, "category": "writing",
  "entry": { "ui": "ui.js", "logic": "logic.js" },
  "collections": {
    "notes": {
      "version": 1, "merge": "keep-both", "indexes": ["createdAt"],
      "schema": {
        "type": "object", "required": ["title", "body", "createdAt"],
        "properties": {
          "title": { "type": "string", "maxLength": 300 },
          "body": { "type": "string" },
          "createdAt": { "type": "integer" },
          "attachments": { "type": "array", "items": { "type": "string" } }
        }
      },
      "search": { "title": "title", "text": ["body"], "route": "/note/{id}" }
    },
    "view": {
      "version": 1, "merge": "latest", "sync": false,
      "schema": { "type": "object", "properties": { "lastOpened": { "type": "string" } } }
    }
  },
  "actions": [{ "id": "create", "title": "New note from text", "accepts": ["text/markdown", "text/plain"] }]
}
```

Two devices edit one note offline, and both versions survive. The last opened note stays on each device.

### Scan

```json
{
  "manifest": 1, "id": "scan", "name": "Scan", "version": "0.1.0", "sdk": 1, "category": "documents",
  "entry": { "ui": "ui.js", "logic": "logic.js" },
  "permissions": ["ai.ocr"],
  "collections": {
    "scans": {
      "version": 1, "merge": "latest", "indexes": ["createdAt"],
      "schema": {
        "type": "object", "required": ["name", "sourceFile", "pageCount", "model", "createdAt"],
        "properties": {
          "name": { "type": "string" },
          "sourceFile": { "type": "string" },
          "pageCount": { "type": "integer" },
          "model": { "type": "string" },
          "createdAt": { "type": "integer" }
        }
      }
    },
    "pages": {
      "version": 1, "merge": "latest", "indexes": ["scan"],
      "schema": {
        "type": "object", "required": ["scan", "number", "title", "text", "source"],
        "properties": {
          "scan": { "type": "string" }, "number": { "type": "integer" },
          "title": { "type": "string" }, "text": { "type": "string" },
          "source": { "enum": ["text", "ocr", "failed"] }
        }
      },
      "search": { "title": "title", "text": ["text"], "route": "/page/{id}" }
    }
  },
  "actions": [{
    "id": "extract-text", "title": "Read the text",
    "accepts": ["application/pdf", "image/*"], "returns": ["text/markdown"]
  }]
}
```

1. The user picks a PDF. `files.pick` returns its info, and `ai.ocr` returns the pages. The first time, the shell asks which model to download.
2. Scan writes the scan and its pages in one `batch`. A page has the ID `<scan>:<number>`, so reading the file again replaces it.
3. "Send to..." calls `actions.send` with the text of all pages. Text over 1 MB goes as a file, which Scan makes for this and then gives up. The shell offers Notes, and the user picks it.
4. Notes writes the note and returns `open: "/note/<id>"`.

A second device may get the records before the PDF. `here: false` lets Scan show "still on your other device", and `files.watch` tells it when the PDF has arrived.

### Habit tracker

```json
{
  "manifest": 1, "id": "habits", "name": "Habits", "version": "0.1.0", "sdk": 1, "category": "tracking",
  "entry": { "ui": "ui.js" },
  "collections": {
    "habits": {
      "version": 1, "merge": "latest-per-field",
      "schema": {
        "type": "object", "required": ["name", "archived"],
        "properties": {
          "name": { "type": "string" }, "archived": { "type": "boolean" },
          "color": { "type": "string" }, "target": { "type": "integer", "minimum": 1 }
        }
      }
    },
    "checks": {
      "version": 1, "merge": "latest", "indexes": ["day"],
      "schema": {
        "type": "object", "required": ["habit", "day"],
        "properties": { "habit": { "type": "string" }, "day": { "type": "string" } }
      }
    }
  }
}
```

- Renaming a habit on one device and changing its colour on another keeps both changes.
- A yes/no check uses the ID `<habit>:<day>`, so checking on two devices gives one check.
- A counted habit, such as glasses of water, uses a random ID per tap, so taps on two devices add up.
- Streaks are calculated from the checks and never stored.

### What the walkthrough changed

- **Indexing is declared.** Notes that arrive by sync must be searchable before Notes is opened.
- **`sync: false`** came from Notes, natural keys and the counter rule from the habit tracker, and `here` from Scan.
- **Conflict tracking needs more than the plan said.** Storing the version an edit came from is not enough once three devices are involved. Records keep what each device has seen.

## To confirm in milestone 1

1. A click inside the plugin frame lets the shell open a file dialog.
2. Entry files with pinned hashes load in the served frame.
3. JSON Schema checks on 1,000 records are fast enough for `batch`.

## Tests the real code needs

- The merge simulation above, against the real engine, plus schema versions and held records.
- The attack cases from the plugin spike, against the real bridge.
- Each of the three apps as an internal app and as a sandboxed plugin, with the same results.
- The [exchange](#the-exchange) between simulated devices, with dropped connections, missing apps, mixed schema versions and wrong clocks.
