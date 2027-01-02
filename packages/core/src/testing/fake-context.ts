import type { OcrPage, SdkError } from '@sandook/sdk';
import type { AppInfo, AppKey, CoreTopic, Persistence, SyncStatus } from '../core.js';
import type { FakeStore } from './fake-sdk.js';
import type { sampleData } from './samples.js';

export interface FakeState {
  /** Nothing installed and nothing stored. */
  empty: boolean;
  /** Calls stay pending until this is set back to false. */
  loading: boolean;
  /** Every call rejects with this. */
  error: SdkError | undefined;
  persistence: Persistence;
  /** The developer setting. On by default here, unlike the real core. */
  installAllowed: boolean;
  /** A shelf of extra apps, to see the shell with a lot installed. */
  many: boolean;
  /** Records in conflict and held records. */
  conflicts: boolean;
  /** Links and their state. */
  sync: SyncStatus;
  /** The parts of each model that are here, and the chosen model. */
  models: { downloaded: Record<string, string[]>; chosen?: string };
  /** How long a model takes to download. */
  downloadMs: number;
  /** What `ai.ocr` reads in any file, and how long each page takes. */
  pages: OcrPage[];
  pageMs: number;
}

/** What the parts of the fake share. */
export interface FakeContext {
  state: FakeState;
  sample: ReturnType<typeof sampleData>;
  store: FakeStore;
  apps: AppInfo[];
  /** Applies the loading and error states to a call. */
  gate(): Promise<void>;
  app(key: AppKey): AppInfo;
  nextId(prefix: string): string;
  clearData(key: AppKey, everywhere?: boolean): void;
  changed(...topics: CoreTopic[]): void;
}
