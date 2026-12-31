import type { Collection, Json } from '@sandook/sdk';
import type { Changes } from './changes.js';
import type { CoreDb, Row } from './records/db.js';
import { TOP } from './records/db.js';

/**
 * Runs one step of an app's migration on a list: each item is at the version before `version`, and
 * the results, one per item and in order, are at `version`.
 */
export type Migrator = (
  collection: string,
  version: number,
  data: Json[],
) => Json[] | Promise<Json[]>;

/** What core knows about an installed app. The manifest is already validated. */
export interface Registration {
  name: string;
  collections: Record<string, Collection>;
  migrate?: Migrator;
}

export interface Context {
  db: CoreDb;
  changes: Changes;
  apps: Map<string, Registration>;
  now(): number;
  newId(): string;
  /** Refuses a plugin's write past its storage limit. */
  beforeGrow?: (app: string, bytes: number) => Promise<void>;
}

export function appRows({ db }: Context, app: string) {
  return db.records.where('[app+collection+id]').between([app], [app, TOP]);
}

export function appHeld({ db }: Context, app: string) {
  return db.held.where('[app+collection+id]').between([app], [app, TOP]);
}

export const rowKey = (row: Pick<Row, 'app' | 'collection' | 'id'>): [string, string, string] => [
  row.app,
  row.collection,
  row.id,
];
