# @sandook/sdk

Types and helpers for writing plugins for [Sandook](https://github.com/Hari31416/sandook), a browser platform for small apps that keep their data on the device.

```sh
pnpm add @sandook/sdk
```

A plugin with a screen exports one entry:

```ts
import { defineUi } from '@sandook/sdk';

export default defineUi({
  mount(root, sdk) {
    sdk.records.watch('lines', async () => {
      const { items } = await sdk.records.list<{ text: string }>('lines');
      root.textContent = items.map(({ data }) => data.text).join(', ');
    });
  },
});
```

Sandook stores the records, syncs them between devices, backs them up and makes them searchable.

- [Writing a Sandook plugin](https://github.com/Hari31416/sandook/blob/main/docs/plugin-guide.md) goes from an empty folder to a published plugin.
- [SDK contracts](https://github.com/Hari31416/sandook/blob/main/docs/contracts.md) has the exact rules.

The package also has `parseManifest`, which is the check that Sandook runs on a plugin's manifest, and `SdkError`, which failed calls throw.

This is an early version, so a `0.x` release might have breaking changes.

## Licence

MIT
