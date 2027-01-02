import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const eslint = new ESLint({ cwd: root });
const rules = [
  'sandook/imports',
  'no-restricted-globals',
  'no-restricted-properties',
  'no-restricted-syntax',
];

async function refusals(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
  const messages = result?.messages ?? [];
  // A snippet that does not parse would otherwise look like a refusal or a pass.
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return messages
    .filter((message) => rules.includes(message.ruleId ?? ''))
    .map((message) => message.message);
}

const refused: [string, string, string][] = [
  ['packages import an app by name', 'packages/core/src/a.ts', `import '@sandook/notes';`],
  ['packages import an app by path', 'packages/sdk/src/a.ts', `import '../../../apps/shell/a.js';`],
  [
    'packages import a plugin',
    'packages/core/src/a.ts',
    `export * from '../../../plugins/x/a.js';`,
  ],
  ['packages load an app lazily', 'packages/core/src/a.ts', `void import('@sandook/notes');`],
  ['packages use an app type', 'packages/core/src/a.ts', `type A = import('@sandook/notes').A;`],
  ['an app imports core', 'apps/notes/src/a.ts', `import '@sandook/core';`],
  [
    'an app imports core by path',
    'apps/notes/src/a.ts',
    `import '../../../packages/core/src/a.js';`,
  ],
  ['an app imports another app', 'apps/notes/src/a.ts', `import '@sandook/shell';`],
  ['a plugin imports core', 'plugins/example/src/a.ts', `import type { A } from '@sandook/core';`],
  ['the shell imports an app elsewhere', 'apps/shell/src/a.ts', `void import('@sandook/notes');`],
  [
    'the registry imports app code eagerly',
    'apps/shell/src/internal-apps.ts',
    `import '@sandook/notes';`,
  ],
  [
    'an app imports the icon of another',
    'apps/notes/src/a.ts',
    `import '@sandook/pdf-tools/icon.svg';`,
  ],
  ['app code imports the fake core', 'apps/notes/src/a.ts', `import '@sandook/core/testing';`],
  [
    'a test folder inside src imports the fake core',
    'apps/notes/src/test/a.ts',
    `import '@sandook/core/testing';`,
  ],
  ['an app test imports the real core', 'apps/notes/test/a.ts', `import '@sandook/core';`],
  [
    'an app test reaches the fake core by path',
    'apps/notes/test/a.ts',
    `import '../../../packages/core/src/testing/index.js';`,
  ],
  ['ai imports core', 'packages/ai/src/a.ts', `import type { A } from '@sandook/core';`],
  ['storage in ai', 'packages/ai/src/a.ts', `indexedDB.open('x');`],
  ['LiteParse outside ai', 'packages/core/src/a.ts', `void import('@llamaindex/liteparse-wasm');`],
  ['Tesseract in an app', 'apps/scan/src/a.ts', `import 'tesseract.js-core/a.js';`],
  ['sync imports core', 'packages/sync/src/a.ts', `import type { A } from '@sandook/core';`],
  ['core imports React', 'packages/core/src/a.ts', `import 'react';`],
  ['dexie outside core', 'apps/shell/src/a.ts', `import 'dexie';`],
  ['dexie in another package', 'packages/sdk/src/a.ts', `import 'dexie/dist/dexie.js';`],
  ['indexedDB', 'apps/shell/src/a.ts', `indexedDB.open('x');`],
  ['window.indexedDB', 'apps/notes/src/a.ts', `window.indexedDB.open('x');`],
  ['navigator.storage', 'plugins/example/src/a.ts', `void navigator.storage.getDirectory();`],
  ['navigator.locks', 'packages/sdk/src/a.ts', `void navigator.locks.query();`],
  ['window.navigator.storage', 'apps/shell/src/a.ts', `void window.navigator.storage.persist();`],
  ['Trystero outside sync', 'packages/core/src/a.ts', `void import('@trystero-p2p/nostr');`],
  ['WebRTC in core', 'packages/core/src/a.ts', `new RTCPeerConnection();`],
  ['WebRTC in the shell', 'apps/shell/src/a.ts', `new window.RTCPeerConnection();`],
  ['storage in sync', 'packages/sync/src/a.ts', `indexedDB.open('x');`],
  ['locks in sync', 'packages/sync/src/a.ts', `void navigator.locks.query();`],
  ['destructured storage', 'apps/shell/src/a.ts', `const { storage } = navigator; void storage;`],
];

const allowed: [string, string, string][] = [
  [
    'an app imports the SDK and UI',
    'apps/notes/src/a.ts',
    `import '@sandook/sdk'; import '@sandook/ui';`,
  ],
  ['an app test imports the fake core', 'apps/notes/test/a.ts', `import '@sandook/core/testing';`],
  [
    'a plugin test imports the fake core',
    'plugins/example/test/a.ts',
    `import '@sandook/core/testing';`,
  ],
  ['an app imports its own files', 'apps/notes/src/a.ts', `import './b.js';`],
  ['the shell imports core', 'apps/shell/src/a.ts', `import '@sandook/core';`],
  [
    'the registry loads an app',
    'apps/shell/src/internal-apps.ts',
    `void import('@sandook/notes');`,
  ],
  [
    'the registry reads a manifest',
    'apps/shell/src/internal-apps.ts',
    `import '@sandook/notes/manifest.json';`,
  ],
  [
    'sync connects',
    'packages/sync/src/a.ts',
    `import '@trystero-p2p/nostr'; new RTCPeerConnection();`,
  ],
  ['core imports the SDK', 'packages/core/src/a.ts', `import '@sandook/sdk';`],
  [
    'core uses storage',
    'packages/core/src/a.ts',
    `import 'dexie'; indexedDB.open('x'); void navigator.locks.query();`,
  ],
];

describe('lint boundaries', () => {
  it.each(refused)('refuses: %s', async (_name, file, code) => {
    expect(await refusals(file, code)).not.toEqual([]);
  });

  it.each(allowed)('allows: %s', async (_name, file, code) => {
    expect(await refusals(file, code)).toEqual([]);
  });
});
