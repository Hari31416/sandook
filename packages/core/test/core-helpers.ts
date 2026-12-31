// First, so that IndexedDB exists before Dexie looks for it.
import './helpers.js';
import type { Json, LogicEntry, Manifest } from '@sandook/sdk';
import { afterEach } from 'vitest';
import type { InternalApp, ShellHooks } from '../src/core.js';
import { composeCore, type Environment } from '../src/create-core.js';
import { fakeShellHooks } from '../src/testing/fake-hooks.js';
import { sampleData } from '../src/testing/samples.js';
import { Directory, KDF } from './files-helpers.js';

export const PLUGIN = 'https://plugins.example.com/sample/manifest.json';
export const MOVED = 'https://elsewhere.example.com/sample/manifest.json';

/** What the fake core offers for any URL, so both cores can be asked the same. */
export const pluginManifest: Manifest = {
  manifest: 1,
  id: 'sample-plugin',
  name: 'Sample plugin',
  version: '1.0.0',
  sdk: 1,
  entry: { ui: 'ui.js' },
  permissions: ['search.all'],
};

export const notes: NonNullable<Manifest['collections']> = {
  notes: {
    version: 1,
    merge: 'latest',
    schema: {
      type: 'object',
      required: ['title'],
      properties: { title: { type: 'string' } },
    },
    search: { title: 'title', route: '/note/{id}' },
  },
};

/** A web server for plugin files: the manifest URL serves the manifest, anything else code. */
export function server() {
  const manifests = new Map<string, Manifest>([
    [PLUGIN, { ...pluginManifest, collections: notes }],
    [MOVED, { ...pluginManifest, collections: notes }],
  ]);
  const fetch = async (url: string) => {
    const manifest = manifests.get(url);
    return new Response(manifest ? JSON.stringify(manifest) : '// code');
  };
  return { manifests, fetch };
}

const sample = (key: string) =>
  sampleData().apps.find((app) => app.key === key)?.manifest as Manifest;

export const journalLogic: LogicEntry = {
  actions: {
    create: async (items, { sdk, progress }) => {
      progress(1, 1);
      const [first] = items;
      const title = first?.kind === 'text' ? first.text : 'A file';
      await sdk.records.put('entries', crypto.randomUUID(), { title });
      return { open: '/' };
    },
  },
};

export const internalApps = (): InternalApp[] => [
  { manifest: sample('journal'), loadLogic: async () => journalLogic },
  { manifest: sample('tally') },
];

/** An internal app whose collection is at `version`, with a step that renames `title`. */
export function diary(version: number, step?: (data: Json) => Json): InternalApp {
  return {
    manifest: {
      manifest: 1,
      sdk: 1,
      id: 'diary',
      name: 'Diary',
      version: `0.${version}.0`,
      entry: { ui: 'ui.js', ...(step && { logic: 'logic.js' }) },
      collections: {
        pages: {
          version,
          merge: 'latest',
          schema: {
            type: 'object',
            required: [version === 1 ? 'title' : 'name'],
            properties: { title: { type: 'string' }, name: { type: 'string' } },
          },
        },
      },
    },
    ...(step && { loadLogic: async () => ({ migrations: { pages: { 2: step } } }) }),
  };
}

export interface Device {
  env: Environment;
  server: ReturnType<typeof server>;
}

export function device(): Device {
  const disk = new Directory();
  const web = server();
  return {
    server: web,
    env: {
      name: crypto.randomUUID(),
      root: async () => disk as unknown as FileSystemDirectoryHandle,
      locks: navigator.locks,
      frameUrl: 'https://frames.example.com/frame.html',
      contained: async () => true,
      fetch: web.fetch,
      kdf: KDF,
    },
  };
}

const open: (() => void)[] = [];
afterEach(() => open.splice(0).forEach((close) => close()));

export async function start(
  on = device(),
  { apps = internalApps(), shell = fakeShellHooks() as ShellHooks } = {},
) {
  const made = await composeCore({ apps, shell }, on.env);
  open.push(made.close);
  return made;
}

export async function install(core: Awaited<ReturnType<typeof start>>['core'], url = PLUGIN) {
  await core.plugins.setInstallAllowed(true);
  return core.plugins.accept((await core.plugins.offerInstall(url)).id);
}

export function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing');
  return value;
}

export async function until(check: () => Promise<boolean>) {
  for (let tries = 0; tries < 200; tries++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('it never happened');
}
