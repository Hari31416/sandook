import type { Category, Json, Manifest, OcrPage } from '@sandook/sdk';
import type { BothState } from '../merge/state.js';
import type { AppInfo, Conflict, HeldRecord, StoredFile } from '../core.js';

export interface SampleRecord {
  app: string;
  collection: string;
  id: string;
  data: Record<string, Json>;
  updatedAt: number;
  /** Set once a `keep-both` record is written. `data` and `updatedAt` show its newest version. */
  both?: BothState;
}

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 31, 6, 30);
const plugin = 'https://plugins.example.com/reading-list/manifest.json';

function manifest(
  id: string,
  name: string,
  rest: Partial<Manifest> & Pick<Manifest, 'entry'>,
): Manifest {
  return { manifest: 1, sdk: 1, id, name, version: '0.1.0', ...rest };
}

function titled(route: string, merge: 'latest' | 'latest-per-field' | 'keep-both') {
  return {
    version: 1,
    merge,
    schema: {
      type: 'object',
      required: ['title'],
      properties: { title: { type: 'string' }, body: { type: 'string' } },
    },
    search: { title: 'title', text: ['body'], route },
  };
}

const apps: AppInfo[] = [
  {
    key: 'journal',
    source: 'internal',
    state: { status: 'ready' },
    manifest: manifest('journal', 'Journal', {
      description: 'Short written entries',
      category: 'writing',
      entry: { ui: 'ui.js', logic: 'logic.js' },
      permissions: ['search.all', 'ai.ocr'],
      collections: {
        entries: titled('/entry/{id}', 'latest-per-field'),
        drafts: titled('/draft/{id}', 'keep-both'),
      },
      actions: [{ id: 'create', title: 'New entry from text', accepts: ['text/plain'] }],
    }),
  },
  {
    key: 'tally',
    source: 'internal',
    state: { status: 'ready' },
    manifest: manifest('tally', 'Tally', {
      description: 'Count anything, one tap at a time',
      category: 'tracking',
      entry: { ui: 'ui.js' },
      collections: { counters: titled('/counter/{id}', 'latest') },
    }),
  },
  {
    key: plugin,
    source: 'plugin',
    state: { status: 'ready' },
    manifest: manifest('reading-list', 'Reading list', {
      description: 'Books and articles to get to',
      category: 'tracking',
      entry: { ui: 'ui.js' },
      permissions: ['search.all'],
      collections: { items: titled('/item/{id}', 'latest') },
    }),
  },
];

const record = (app: string, collection: string, id: string, title: string, age: number) => ({
  app,
  collection,
  id,
  data: { title, body: `${title}. Added from the sample data.` },
  updatedAt: now - age * DAY,
});

const records: SampleRecord[] = [
  record('journal', 'entries', 'e1', 'Monsoon packing list', 1),
  record('journal', 'entries', 'e2', 'Plumber came about the tank', 9),
  record('tally', 'counters', 'c1', 'Gas cylinders this year', 3),
  record(plugin, 'items', 'i1', 'The Overstory', 20),
];

const file = (
  id: string,
  name: string,
  mime: string,
  size: number,
  owners: string[],
): StoredFile => ({ id, name, mime, size, createdAt: now - DAY, here: true, apps: owners });

const files: StoredFile[] = [
  file('f1', 'electricity-bill.pdf', 'application/pdf', 482_113, ['journal']),
  file('f2', 'receipt.jpg', 'image/jpeg', 1_904_551, []),
  { ...file('f3', 'warranty.pdf', 'application/pdf', 96_004, ['journal']), here: false },
];

const conflicts: Conflict[] = [
  {
    app: 'journal',
    appName: 'Journal',
    collection: 'entries',
    id: 'e1',
    title: 'Monsoon packing list',
    route: '/entry/e1',
    versions: 2,
  },
];

const held: HeldRecord[] = [
  {
    app: 'tally',
    appName: 'Tally',
    collection: 'counters',
    id: 'c1',
    reason: { kind: 'clock-ahead', deviceId: 'device-4f2a', appliesAt: now + 3_600_000 },
  },
];

const extras: [id: string, name: string, description: string, category?: Category][] = [
  ['scan', 'Scan', 'Turn a photo or PDF into text', 'documents'],
  ['pdf-join', 'PDF joiner', 'Merge, split and reorder pages', 'documents'],
  ['sign', 'Sign', 'Put your signature on a document', 'documents'],
  ['letters', 'Letters', 'Drafts for the things you keep putting off', 'writing'],
  ['shrink', 'Shrink', 'Make images small enough to send', 'media'],
  ['trim', 'Trim', 'Cut a clip without uploading it', 'media'],
  ['palette', 'Palette', 'Pull colours out of a picture', 'media'],
  ['units', 'Units', 'Length, weight, tola and bigha', 'converters'],
  ['time-zones', 'Time zones', 'What time is it for them?', 'converters'],
  ['json', 'JSON', 'Format, compare and query', 'developer'],
  ['regex', 'Regex', 'Try a pattern on real text', 'developer'],
  ['uuid', 'IDs', 'UUIDs, ULIDs and hashes', 'developer'],
  ['budget', 'Budget', 'Where the money went this month', 'tracking'],
  ['recipes', 'Recipes', 'What to cook with what is there'],
];

/** Enough apps to need shelves. */
export function manyApps(): AppInfo[] {
  return extras.map(([id, name, description, category]) => ({
    key: id,
    source: 'internal',
    state: { status: 'ready' },
    manifest: manifest(id, name, {
      description,
      ...(category ? { category } : {}),
      entry: { ui: 'ui.js' },
    }),
  }));
}

/** A fresh copy each time, so one test cannot change another's data. */
export function sampleData() {
  return structuredClone({ apps, records, files, conflicts, held, now });
}

/** What a small scan gives: a title, a table and a page that failed. */
export const samplePages = (): OcrPage[] => [
  {
    markdown: '# Northwind Lantern Supply\n\nInvoice number: SD-4821\n\nPayment is due in 30 days.',
    source: 'ocr',
  },
  {
    markdown: '| Item | Price |\n|---|---|\n| Brass lantern | 1050 |\n| Oil can | 640 |',
    source: 'ocr',
  },
  { markdown: '', source: 'failed' },
];
