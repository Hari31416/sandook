export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Stop = () => void;

export interface Manifest {
  manifest: 1;
  id: string;
  name: string;
  version: string;
  sdk: 1;
  description?: string;
  /** Where the shell shelves the app. Without one it goes under "Other". */
  category?: Category;
  icon?: string;
  entry: { ui?: string; logic?: string };
  permissions?: Permission[];
  /** The hosts `net.fetch` may contact. The user sees them before installing. */
  network?: NetworkAccess[];
  frame?: { isolated?: boolean; clipboardWrite?: boolean };
  collections?: Record<string, Collection>;
  actions?: ActionSpec[];
}

export type Category =
  | 'writing'
  | 'tracking'
  | 'documents'
  | 'media'
  | 'converters'
  | 'developer'
  | 'games'
  | 'learning';
export type Permission = 'search.all' | 'ai.ocr' | 'ai.embed' | 'ai.generate';

export interface NetworkAccess {
  /** An exact name such as "api.example.com". */
  host: string;
  /** One line for the user. */
  why: string;
}

export type MergeStrategy = 'latest' | 'latest-per-field' | 'keep-both';

export interface Collection {
  /** Raise only for a breaking change, and add a migration. Changing `merge` is one. */
  version: number;
  schema: JsonSchema;
  merge: MergeStrategy;
  /** Default true. False keeps the records on this device. */
  sync?: boolean;
  indexes?: string[];
  search?: { title: string; text?: string[]; route: string };
}

export interface ActionSpec {
  id: string;
  title: string;
  accepts: string[];
  returns?: string[];
}

export type JsonSchema = Record<string, unknown>;

export interface UiEntry {
  // The contract lets mount return nothing or a cleanup function.
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
  mount(root: HTMLElement, sdk: Sdk): void | (() => void);
}

export interface LogicEntry {
  /** An action is not repeated if it fails part way, so write its records in one `batch` at the end. */
  actions?: Record<string, (input: Item[], ctx: ActionContext) => Promise<ActionResult>>;
  /**
   * Keyed by collection, then target version. A migration must give the same output everywhere:
   * no clock, no random values, no SDK calls.
   */
  migrations?: Record<string, Record<number, (data: Json) => Json>>;
}

export interface Sdk {
  records: Records;
  files: Files;
  actions: Actions;
  search: {
    /** Covers the app's own entries. `all` needs the `search.all` permission. */
    query(text: string, options?: { limit?: number; all?: boolean }): Promise<Hit[]>;
  };
  route: {
    current(): Promise<string>;
    go(path: string): Promise<void>;
    watch(fn: (path: string) => void): Stop;
  };
  theme: { watch(fn: (tokens: Record<string, string>) => void): Stop };
  net: Net;
  ai: Ai;
}

export interface Net {
  /**
   * https only, to a host in the manifest's `network`. The service must allow Sandook's address
   * through CORS. Resolves for any status. Fails with `network` when there is no readable answer, and
   * with `unsupported` in a Sandook too old to have it.
   */
  fetch(url: string, options?: NetRequest): Promise<NetResponse>;
}

export interface NetRequest {
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string | Blob;
}

export interface NetResponse {
  status: number;
  /** Names in lower case. Only those the service exposes. */
  headers: Record<string, string>;
  body: Blob;
}

export interface Hit {
  title: string;
  snippet: string;
  app: string;
  route: string;
  score: number;
}

export interface Records {
  get<T>(collection: string, id: string): Promise<Rec<T> | undefined>;
  /** A page holds at most 1,000 records. */
  list<T>(collection: string, query?: Query): Promise<{ items: Rec<T>[]; next?: string }>;
  /**
   * With `base`, fails with `stale` when the record changed since it was read. `keep-both`
   * collections require it for any existing record. Use `crypto.randomUUID()` for new things, or
   * a natural key when two devices could create the same one. The returned `base` covers what
   * was just written.
   */
  put<T>(collection: string, id: string, data: T, options?: PutOptions): Promise<Rec<T>>;
  /** Changes top-level fields. Refused on `keep-both`. */
  update<T>(collection: string, id: string, fields: Partial<T>): Promise<Rec<T>>;
  delete(collection: string, id: string, options?: { base?: string }): Promise<void>;
  /**
   * All or nothing on this device, at most 1,000 writes. Another device can briefly see part of it
   * after sync.
   */
  batch(writes: Write[]): Promise<void>;
  /** Writing with the returned `base` settles a conflict. */
  versions<T>(collection: string, id: string): Promise<{ base: string; items: Rec<T>[] }>;
  /** Also fires for changes from sync or another tab. */
  watch(collection: string, fn: (changedIds: string[]) => void): Stop;
}

export interface PutOptions {
  base?: string;
  /**
   * `keep-both` only, for text a person is typing. A put whose `base` is out of date is stored
   * beside the versions it has not seen, replacing only those `base` covers, instead of failing.
   */
  stale?: 'fail' | 'keep-both';
}

export interface Rec<T> {
  id: string;
  data: T;
  updatedAt: number;
  /** Opaque. Says which state the app has seen. */
  base: string;
  /** `keep-both` only: other versions exist. */
  conflict: boolean;
}

export interface Query {
  index?: string;
  equals?: Json;
  from?: Json;
  to?: Json;
  order?: 'asc' | 'desc';
  limit?: number;
  cursor?: string;
}

export type Write =
  | ({ op: 'put'; collection: string; id: string; data: Json } & PutOptions)
  | { op: 'update'; collection: string; id: string; fields: Record<string, Json> }
  | { op: 'delete'; collection: string; id: string; base?: string };

/** A file never changes. Editing one makes a new file. */
export interface Files {
  create(data: Blob, info: { name: string }): Promise<FileInfo>;
  info(id: string): Promise<FileInfo | undefined>;
  read(id: string): Promise<Blob>;
  list(): Promise<FileInfo[]>;
  /** Ends this app's access. It does not erase the file, since another app may use it. */
  remove(id: string): Promise<void>;
  /** Opens the shell's picker. The app gains access to what the user picks. */
  pick(options?: { accept?: string[]; multiple?: boolean }): Promise<FileInfo[]>;
  /**
   * Called with the files that this app gained, lost or renamed, or whose content arrived from
   * another device.
   */
  watch(fn: (changedIds: string[]) => void): Stop;
  /** Saves a copy outside Sandook through the shell's dialog. */
  export(id: string): Promise<void>;
}

export interface FileInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
  /** False: another device has the content, this one does not yet. */
  here: boolean;
}

export interface Actions {
  /** The user picks the target. Resolves to undefined if they cancel. */
  send(items: Item[]): Promise<ActionResult | undefined>;
}

/** A text item is limited to 1 MB. Larger content goes in a file. */
export type Item =
  { kind: 'text'; mime: string; text: string } | { kind: 'file'; mime: string; fileId: string };

export interface ActionContext {
  sdk: Sdk;
  signal: AbortSignal;
  progress(done: number, total?: number): void;
}

export interface ActionResult {
  items?: Item[];
  /** A route in the target app. The shell goes there. */
  open?: string;
}

/** Runs on the device, with the model the user picked. Undefined in a Sandook too old to have it. */
export interface Ai {
  /**
   * Reads the text of a PDF or a picture. Needs the `ai.ocr` permission. Without a model, the shell
   * asks the user to download one, and the call fails with `cancelled` if they close that dialog.
   * Keep the text: another model, or a later version of this one, can read a page differently.
   */
  ocr(fileId: string, options?: OcrOptions): Promise<OcrResult>;
}

export interface OcrOptions {
  signal?: AbortSignal;
  /** Counts pages. */
  onProgress?: (done: number, total: number) => void;
}

export interface OcrResult {
  /** In order, one for each page of the file. */
  pages: OcrPage[];
  /** A name to show. */
  model: string;
}

export interface OcrPage {
  /** Empty for a blank page. */
  markdown: string;
  /** `text` was taken from the PDF itself. A `failed` page could not be read. */
  source: 'text' | 'ocr' | 'failed';
}
