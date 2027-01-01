// What sync needs from whoever keeps the data. Core implements it, so this package has no storage.

export interface RecordRef {
  app: string;
  collection: string;
  id: string;
}

/** One state of one record. What is inside is for the store to check and merge. */
export interface SyncedState extends RecordRef {
  state: unknown;
}

export interface CollectionDigest {
  app: string;
  collection: string;
  digest: string;
}

/** How many records of one app changed here. */
export interface AppChanges {
  app: string;
  added: number;
  changed: number;
  removed: number;
}

export interface Applied {
  /** Records whose stored states changed, to pass on to other devices. */
  touched: RecordRef[];
  /** For the user to see. Only apps in which something they can see changed. */
  changes: AppChanges[];
  /** Inputs that were not record states. */
  skipped: number;
}

/** What this device and the other had in one bucket once everything of theirs was merged here. */
export type Pair = [mine: string, theirs: string];

export interface SyncStore {
  collections(): Promise<CollectionDigest[]>;
  /** One per bucket, "" for an empty one. An empty list if the collection does not sync here. */
  buckets(app: string, collection: string): Promise<string[]>;
  records(app: string, collection: string, bucket: number): Promise<[id: string, digest: string][]>;
  states(app: string, collection: string, ids: string[]): Promise<SyncedState[]>;
  apply(states: unknown[]): Promise<Applied>;
  /** By bucket. */
  pairs(link: string, app: string, collection: string): Promise<Map<number, Pair>>;
  savePairs(
    link: string,
    app: string,
    collection: string,
    pairs: ReadonlyMap<number, Pair>,
  ): Promise<void>;
  /**
   * Changes that did not come from `apply`. No IDs means that something in the collection changed
   * and only comparing can tell what.
   */
  subscribe(fn: (change: { app: string; collection: string; ids: string[] }) => void): () => void;
}

/** Content to get from another device. */
export interface WantedFile {
  hash: string;
  size: number;
  /** Bytes saved from an earlier attempt, from the start of the file. */
  have: number;
}

/** File content by SHA-256. At most one file is being written. */
export interface FileStore {
  /** What records refer to and is not here. */
  wanted(): Promise<WantedFile[]>;
  /** Undefined if it is not here, or no record that syncs refers to it. */
  open(hash: string): Promise<Blob | undefined>;
  /** In order from `have`. */
  write(hash: string, at: number, bytes: Uint8Array): Promise<void>;
  /** Stores the complete file. False if it does not match its hash. */
  finish(hash: string): Promise<boolean>;
  /** Stops writing and keeps what can be continued. */
  interrupt(hash: string): Promise<void>;
  /** How much was kept. */
  saved(hash: string): Promise<number>;
  discard(hash: string): Promise<void>;
}

/** So that tests control time. */
export interface Timers {
  /** Calling the result cancels it. */
  after(ms: number, fn: () => void): () => void;
}
