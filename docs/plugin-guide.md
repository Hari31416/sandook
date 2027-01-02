# Writing a Sandook plugin

A plugin is a small web app that runs inside Sandook. You write the screen and say what data it keeps. Sandook stores that data, syncs it between devices, backs it up and makes it searchable.

This guide takes you from an empty folder to a published plugin. The exact rules are in [contracts.md](contracts.md), and that file wins if the two ever differ. For a complete plugin, see the habit tracker in [plugins/example](../plugins/example/README.md).

## Is a plugin the right choice?

If your tool already runs at its own address, you might not need a plugin. The user can add it under Settings, then Websites, and it opens in a new tab.

|                                        | Plugin                                                                     | Website               |
| -------------------------------------- | -------------------------------------------------------------------------- | --------------------- |
| Data                                   | Stored, synced and backed up by Sandook                                    | You store it yourself |
| Search, "Send to..." and dropped files | Yes                                                                        | No                    |
| Network                                | Only the hosts you list, through Sandook                                   | Anything              |
| Browsers                               | Needs one that supports the sandbox, see [below](#what-the-sandbox-allows) | Any                   |

A plugin is a good fit for personal data that people want on all their devices, such as a tracker or a list. A website is better if the tool needs free network access, WebGPU in a worker, or users who do not have Sandook.

## A first plugin

Let us build Jotter, which keeps short lines of text. You need Node and pnpm.

### 1. Set up the folder

```sh
mkdir jotter && cd jotter
pnpm init
pnpm pkg set type=module
pnpm add @sandook/sdk
pnpm add -D vite typescript
```

If you work inside this repository instead, make the folder under `plugins/` and use `"@sandook/sdk": "workspace:*"`.

The folder will look like this:

```txt
jotter/
  package.json
  vite.config.ts
  public/manifest.json
  src/ui.ts
  src/logic.ts
```

### 2. Describe it in `public/manifest.json`

```json
{
  "manifest": 1,
  "id": "jotter",
  "name": "Jotter",
  "version": "0.1.0",
  "sdk": 1,
  "description": "Short lines of text.",
  "category": "writing",
  "entry": { "ui": "ui.js", "logic": "logic.js" },
  "collections": {
    "lines": {
      "version": 1,
      "merge": "latest",
      "indexes": ["createdAt"],
      "schema": {
        "type": "object",
        "required": ["text", "createdAt"],
        "properties": {
          "text": { "type": "string", "maxLength": 500 },
          "createdAt": { "type": "integer" }
        }
      },
      "search": { "title": "text", "route": "/line/{id}" }
    }
  },
  "actions": [{ "id": "add", "title": "Add to Jotter", "accepts": ["text/plain"] }]
}
```

### 3. Draw the screen in `src/ui.ts`

Sandook calls `mount` with an empty element and the SDK. Every SDK call is async.

```ts
import { defineUi } from '@sandook/sdk';

interface Line {
  text: string;
  createdAt: number;
}

const styles = `
  main { box-sizing: border-box; min-height: 100%; padding: 1.5rem 1rem;
    background: var(--sandook-bg); color: var(--sandook-text);
    font: 1rem/1.5 var(--sandook-font-sans); }
`;

export default defineUi({
  mount(root, sdk) {
    const style = document.createElement('style');
    style.textContent = styles;
    const main = document.createElement('main');
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'New line');
    const list = document.createElement('ul');
    const problem = document.createElement('p');
    problem.setAttribute('role', 'alert');
    main.append(input, problem, list);
    root.append(style, main);

    const report = (error: unknown) => {
      problem.textContent = error instanceof Error ? error.message : String(error);
    };

    async function draw() {
      const { items } = await sdk.records.list<Line>('lines', {
        index: 'createdAt',
        order: 'desc',
        limit: 100,
      });
      list.replaceChildren(
        ...items.map(({ data }) => {
          const item = document.createElement('li');
          item.textContent = data.text;
          return item;
        }),
      );
    }

    // Not a <form>: the sandbox blocks form submission.
    input.onkeydown = (event) => {
      const text = input.value.trim();
      if (event.key !== 'Enter' || event.isComposing || !text) return;
      const line: Line = { text, createdAt: Date.now() };
      sdk.records.put('lines', crypto.randomUUID(), line).then(() => {
        input.value = '';
        problem.textContent = '';
      }, report);
    };

    // Also fires for changes from another tab or device.
    sdk.records.watch('lines', () => void draw().catch(report));
    sdk.theme.watch((tokens) => {
      for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
    });
    draw().catch(report);
  },
});
```

### 4. Accept text from other apps in `src/logic.ts`

This part runs in a worker, without a screen, even when the plugin is not open. Skip it, along with `entry.logic` and `actions` in the manifest, if your plugin does not need it.

```ts
import { defineLogic, type Write } from '@sandook/sdk';

export default defineLogic({
  actions: {
    async add(items, { sdk }) {
      const writes: Write[] = [];
      for (const item of items) {
        // Another app sends text. A .txt dropped on Sandook arrives as a file.
        const text =
          item.kind === 'text' ? item.text : await (await sdk.files.read(item.fileId)).text();
        const data = { text: text.slice(0, 500), createdAt: Date.now() };
        writes.push({ op: 'put', collection: 'lines', id: crypto.randomUUID(), data });
      }
      await sdk.records.batch(writes);
      return { open: '/' };
    },
  },
});
```

### 5. Build it with `vite.config.ts`

Each entry has to be one classic script that sets the global `sandookPlugin`. This config builds one entry at a time, and the mode picks which one:

```ts
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const name = mode === 'logic' ? 'logic' : 'ui';
  return {
    // Libraries such as React read this, and there is no `process` in the sandbox.
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      // The second build must not delete the first.
      emptyOutDir: name === 'ui',
      lib: {
        entry: `src/${name}.ts`,
        formats: ['iife'],
        name: 'sandookPlugin',
        fileName: () => `${name}.js`,
      },
    },
    // Sandook fetches the files from its own address, so CORS has to be on.
    preview: { port: 4180, cors: true },
  };
});
```

```sh
pnpm exec vite build && pnpm exec vite build --mode logic
pnpm exec vite preview
```

### 6. Install it

1. Run Sandook with `make run` in this repository. `make dev` will not do, since it uses a fake core that does not run plugins.
2. Open Settings, then Plugins, and turn on "Allow installing plugins".
3. Enter `http://localhost:4180/manifest.json` and press "Check plugin".
4. Check what it asks for and press "Install plugin".

After a change, build again and press "Check for update". Sandook compares the code too, so you do not have to raise the version each time while developing.

## The manifest

| Key               | Needed | What it is                                                                                                                                |
| ----------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest`, `sdk` | Yes    | Always `1` for now                                                                                                                        |
| `id`              | Yes    | 2 to 40 lowercase letters, digits and `-`, starting with a letter. It cannot change when the plugin moves                                 |
| `name`, `version` | Yes    | Shown to the user. The version is semver                                                                                                  |
| `entry`           | Yes    | `ui` for a screen, `logic` for actions and migrations, or both                                                                            |
| `description`     | No     | At most 500 characters                                                                                                                    |
| `category`        | No     | `writing`, `tracking`, `documents`, `media`, `converters`, `developer`, `games` or `learning`. Without one, the plugin goes under "Other" |
| `icon`            | No     | An SVG or PNG, at most 256 KB. Without one, Sandook draws a label from the `id`                                                           |
| `collections`     | No     | The data you keep, see [Records](#records)                                                                                                |
| `actions`         | No     | What other apps can send you, see [Actions](#actions)                                                                                     |
| `permissions`     | No     | `search.all` to search all apps, and `ai.ocr` to [read text from files](#read-text-from-files). `ai.embed` and `ai.generate` do nothing yet                                                         |
| `network`         | No     | The hosts you contact, see [Network](#network)                                                                                            |
| `frame`           | No     | `clipboardWrite` to copy to the clipboard, `isolated` for multi-threaded WASM                                                             |

Ask for as little as you can, since the user sees the whole list before installing.

Paths are relative to the manifest, and the files must be in its folder or below it. `parseManifest` from `@sandook/sdk` is the same check that Sandook runs, so you can call it in a test:

```ts
import { parseManifest } from '@sandook/sdk';
import manifest from '../public/manifest.json';

const result = parseManifest(manifest);
if (!result.ok) throw new Error(result.problems.join('\n'));
```

## Records

A record is a JSON object of at most 1 MB, in a collection that the manifest declares. Sandook checks each write against the schema.

### Choose how edits merge

Two devices can change the same record while offline. `merge` says what happens when they meet:

| Strategy           | What happens                                  | Good for                                                                   |
| ------------------ | --------------------------------------------- | -------------------------------------------------------------------------- |
| `latest`           | The later write wins whole                    | Things that are written once or replaced whole                             |
| `latest-per-field` | The later write wins for each top-level field | Settings and items with separate fields, such as a habit's name and colour |
| `keep-both`        | Both versions stay until someone settles it   | Long text that a person types                                              |

Decide this before you have users, since changing it later counts as a breaking change.

With `latest-per-field`, change single fields with `update`. A `put` writes the whole record, so it can undo a change to another field.

With `keep-both`, pass the `base` you last read when you save. For text that is being typed, also pass `stale: 'keep-both'`, so that an edit from another tab is kept too. If a record has `conflict: true`, call `versions`, let the user choose, and write the result with the `base` that `versions` gave you.

### Choose IDs

- Use `crypto.randomUUID()` for things a person creates.
- Use a natural key when two devices could create the same thing. The habit tracker uses `<habit>:2026-12-31` for a daily check, so checking on two devices gives one check.
- Do not keep a counter in a record, since two devices that add 1 would lose one of them. Store one record for each event and add them up.

### Read and watch

- `list` returns at most 1,000 records at a time. Call it again with `cursor` set to `next` until there is no `next`.
- To sort or filter by a field, put it in `indexes`. Records without that field are left out of such a list.
- Read again when `watch` fires. That one habit keeps the screen right after a sync, or a change in another tab.
- `batch` writes up to 1,000 records, all or nothing, on this device. Another device can see part of it for a moment.

Set `"sync": false` on a collection that belongs to one device, such as the last opened item.

### The schema

Schemas use a small part of JSON Schema: types, `properties`, `required`, `items`, `enum`, `const`, `anyOf`, lengths and ranges. There is no `$ref` or `pattern`. You can write Zod and generate the JSON, but `z.record`, discriminated unions and `.default()` are refused.

### Search

`search` in a collection names the field to show as the title, other fields to look in, and the route of a record. Sandook indexes the records by itself, including the ones that arrive by sync. When the user picks a result, your plugin opens at that route, which you read with `sdk.route.current()` and `sdk.route.watch()`.

### Change the data later

You can add an optional field without a new version. For a breaking change, such as a renamed field, raise the collection's `version` and add a migration in the logic entry, keyed by the version it leads to:

```ts
import { defineLogic } from '@sandook/sdk';

export default defineLogic({
  migrations: {
    lines: {
      2: (data) => {
        const { text, ...rest } = data as { text: string; createdAt: number };
        return { ...rest, body: text };
      },
    },
  },
});
```

A migration has to give the same output on every device, so it uses no clock, no random values and no SDK calls. Keep the old ones, because some user might skip a few versions.

## Files

Content larger than 1 MB goes in a file, at most 200 MB each. A file never changes, so editing one means creating a new one.

- `files.create` stores a `Blob` and gives you an ID to keep in a record.
- `files.pick` opens Sandook's file dialog. Call it from a click.
- `files.export` saves a copy outside Sandook. Normal downloads are blocked.
- `files.remove` ends your access. The file itself stays, since another app might use it.

Your plugin only sees files it created, files the user picked for it, and files an action gave it. Records can arrive before the file does, so check `here` in the file's info and show something like "still on your other device" when it is false. `files.watch` calls you when the content arrives, and when your plugin gains or loses a file.

## Read text from files

`sdk.ai.ocr` reads the text in a PDF or an image that your plugin can reach. It runs on the user's device. Add `"permissions": ["ai.ocr"]` to the manifest, or the call fails with `denied`.

```ts
if (!sdk.ai) throw new Error('Please update Sandook to read text from files.');
const { pages } = await sdk.ai.ocr(fileId, {
  signal: controller.signal,
  onProgress: (done, total) => showProgress(done, total),
});
const text = pages.map((page) => page.markdown).join('\n\n');
```

- **The user picks the model.** If there is none yet, Sandook asks the user to download one, and your call waits. It fails with `cancelled` if they close the dialog.
- **Look at `source` for each page.** `failed` means this page could not be read, so tell the user which one. A blank page has empty `markdown`.
- **Keep the text in a record.** Reading takes seconds for each page, and another model can give a slightly different text.
- **Let the user cancel**, by passing a `signal`. A file can have at most 500 pages.
- **Older versions of Sandook** have no `sdk.ai`, so check for it if the rest of your plugin works without it.

## Actions

An action lets other apps send you text or files. Declare the types it `accepts`, such as `text/plain` or `image/*`, and handle it in the logic entry. An item is either text or a file, and a type such as `text/plain` can come as both.

- Write your records in one `batch` at the end, since a failed action is not repeated.
- For long work, call `ctx.progress(done, total)` and stop when `ctx.signal` is aborted. An action has 5 minutes. Time spent waiting for `sdk.ai` does not count.
- Return `items` to give something back to the sender, and `open` to take the user to a route in your plugin.

To send something yourself, call `sdk.actions.send(items)`. The user picks the target, so you do not need a permission. It gives `undefined` if they cancel.

## Network

The sandbox blocks all network access, including `fetch`, CDN scripts and remote fonts. If you need a web service, name its host and say why in the manifest:

```json
"network": [{ "host": "api.example.com", "why": "Gets the exchange rates of the day" }]
```

Then ask Sandook to make the request:

```ts
const { status, body } = await sdk.net.fetch('https://api.example.com/rates', {
  headers: { Accept: 'application/json' },
});
if (status !== 200) throw new Error(`The service answered ${status}.`);
const rates: unknown = JSON.parse(await body.text());
```

- **The service must allow Sandook through CORS.** Without that, the call fails with `network`, the same as when the device is offline. Check this before you build on a service.
- Only `https` and exact host names work. There are no wildcards, IP addresses, other ports or redirects, and `localhost` is refused too.
- A status such as 404 is an answer and not an error, so check `status`.
- Each request and each answer can be 50 MB and take 2 minutes. Streaming and WebSockets are not supported.
- Nothing is cached, so keep what you need in a record. That also makes the plugin useful offline.
- Images and fonts have to be fetched as data and used through a `blob:` URL.

Write the `why` for the user, since the install dialog shows it in quotes as your words.

**API keys.** Ask the user for their own key, because anyone can read a key that is in your code. Keep it in a collection with `"sync": false`, or it will go to every linked device. A backup includes it either way.

Older versions of Sandook ignore `network`, and there the call fails with `unsupported`. So the plugin should still open when its service cannot be reached.

## What the sandbox allows

Your code runs in an iframe with an origin of its own, and the logic entry runs in a worker inside one.

| Does not work                                        | Use this                                             |
| ---------------------------------------------------- | ---------------------------------------------------- |
| `localStorage`, IndexedDB, cookies                   | `sdk.records` and `sdk.files`                        |
| `<form>` submission. No `submit` event fires         | Handle the click and the Enter key                   |
| `alert`, `confirm`, `prompt`, pop-ups                | Draw your own in the page                            |
| Downloads                                            | `sdk.files.export`                                   |
| `import()`, module scripts, files next to your entry | Bundle everything into the one script, at most 10 MB |
| `fetch`, WebSocket, WebRTC                           | `sdk.net.fetch`                                      |
| Cookies and sign-in pages of a service               | An API key from the user                             |
| `crypto.subtle`, in the logic entry only | A small library in your bundle. `crypto.randomUUID()` works in both |

Inline your CSS and images. With Vite, `import styles from './styles.css?inline'` gives the CSS as text to put in a `<style>` element. WASM works if its bytes are in the bundle.

Plugins need a browser that enforces the `Connection-Allowlist` header, which Chrome does from version 152. Elsewhere Sandook lists the plugin but does not run it. Edge has not been tested yet.

## How it should look

Your plugin fills the area beside Sandook's sidebar, and it should feel like part of the same app.

**Colours.** Sandook has light and dark themes, and the user also picks a paint colour that changes the accent. So take every colour from the theme variables. Put them on your root element, as Jotter does, and use them in your CSS. `theme.watch` calls you once at the start and again after each change.

| Variables                                                                                    | For                                                          |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `--sandook-bg`, `--sandook-surface`, `--sandook-surface-sunken`                              | The page, cards on it, and hovered or recessed areas         |
| `--sandook-text`, `--sandook-text-muted`                                                     | Text and secondary text                                      |
| `--sandook-border`, `--sandook-border-strong`                                                | Lines, and the edges of inputs and buttons                   |
| `--sandook-accent`, `--sandook-accent-hover`, `--sandook-accent-fg`, `--sandook-accent-soft` | The main button, its hover, the text on it, and a light tint |
| `--sandook-danger`, `--sandook-danger-soft`, `--sandook-success`                             | Errors and success                                           |
| `--sandook-focus`                                                                            | The focus outline                                            |
| `--sandook-radius`                                                                           | Rounded corners                                              |
| `--sandook-font-sans`, `--sandook-font-display`, `--sandook-font-mono`                       | Font stacks                                                  |

The accent can be any hue, so do not put a fixed colour next to it.

**Fonts.** The sandbox cannot load Sandook's own fonts, so these stacks fall back to a system font. That is expected. Use the variables anyway, and embed a font only if your plugin really needs it.

**Layout.**
- Give your outer element `min-height: 100%` and the background colour, or the page will show white below short content.
- Keep the content in a centred column. The habit tracker uses 48rem, with a padding of 1rem on phones and 2rem on wider screens.
- Check it at 360px wide. Nothing should scroll sideways.
- Under `@media (pointer: coarse)`, make buttons and inputs at least 2.75rem high.

**Controls.** One main button on a screen is usually enough. Use real `button`, `label` and `input` elements, keep the focus outline visible, and give icon buttons a label.

**Words.** Write plain, full sentences. An error should say what happened and what the user can do next.

## Errors

A failed call throws an `SdkError` with a `code`, so show a message and keep what the user typed.

| Code          | What it usually means                                       |
| ------------- | ----------------------------------------------------------- |
| `invalid`     | The data does not match the schema, or an argument is wrong |
| `denied`      | A permission or a host is missing in the manifest           |
| `not-found`   | There is no such record or file for your plugin             |
| `stale`       | The record changed since you read it. Read it again         |
| `not-here`    | The file's content is still on another device               |
| `quota`       | Storage is full, or a limit was reached                     |
| `network`     | No readable answer: offline, CORS or a redirect             |
| `cancelled`   | The user cancelled, or it took too long                     |
| `unsupported` | This version of Sandook or this browser cannot do it        |
| `internal`    | Something went wrong inside Sandook or your action          |

The user is asked at every 100 MB that a plugin stores.

## Publish

Any static host works if it uses https and sends this header for your files:

```txt
Access-Control-Allow-Origin: *
```

On Cloudflare, a `_headers` file in `public/` does this. The habit tracker has [one you can copy](../plugins/example/public/_headers). Also keep the cache short, so that an update is found soon.

**Choose the address carefully.** The manifest URL is the plugin's identity, and its data is stored under it. If you move later, each user has to approve the move on each device. So use a domain you plan to keep.

To release an update, raise `version`, build and upload. Nothing updates by itself: the user presses "Check for update", sees what is new, and approves it. Until then the old code keeps running, so a web service you run should keep working with older versions.

Before you share the link:

- Install it from the published address, and not only from localhost.
- Try it in light and dark, and at phone width.
- Reload while offline and check that it still opens.
- Edit the same record on two linked devices while both are offline, then let them sync.
- Update from the previous version with real data in it, above all if you wrote a migration.
