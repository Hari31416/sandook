// What the shell codes against. Failed calls reject with SdkError.
import type {
  Category,
  ActionResult,
  ActionSpec,
  FileInfo,
  Hit,
  Item,
  LogicEntry,
  Manifest,
  Permission,
  Sdk,
  SdkError,
  Stop,
  UiEntry,
} from '@sandook/sdk';
import type { ModelTask } from '@sandook/ai/models';
import type { ConnectionStatus, FileStatus, IceServer } from '@sandook/sync';

/** What data is stored under: the `id` of an internal app, the manifest URL of a plugin. */
export type AppKey = string;

export type CreateCore = (options: CoreOptions) => Promise<Core>;

export interface CoreOptions {
  apps: InternalApp[];
  shell: ShellHooks;
  /** Where the plugin frame document is served, which depends on the build. */
  frameUrl?: string;
}

export interface InternalApp {
  /** The raw JSON. Core validates it and refuses to start if it is invalid. */
  manifest: unknown;
  iconUrl?: string;
  loadUi?: () => Promise<UiEntry>;
  loadLogic?: () => Promise<LogicEntry>;
}

/** What only the shell can do: dialogs, routing and theme. */
export interface ShellHooks {
  /** Resolves to undefined when the user cancels. */
  chooseAction(request: {
    from: AppKey;
    items: Item[];
    choices: ActionChoice[];
  }): Promise<({ choice: ActionChoice } & RunOptions) | undefined>;
  /** Behind `files.pick`. Resolves to an empty list when the user cancels. */
  pickFiles(request: { app: AppKey; accept?: string[]; multiple: boolean }): Promise<PickedFile[]>;
  /** Behind `files.export`. */
  saveFile(file: { name: string; data: Blob }): Promise<void>;
  /** A plugin reached its storage limit. True lets it keep writing. */
  allowMoreStorage(request: { app: AppKey; usedBytes: number }): Promise<boolean>;
  /**
   * An app needs a model and none is ready. Resolves to true once one is, or to false if the user
   * closed the dialog. `signal` aborts when no app waits for it any more.
   */
  needModel(request: { app: AppKey; task: ModelTask; signal: AbortSignal }): Promise<boolean>;
  route: {
    current(app: AppKey): string;
    /** Also used to follow the `open` route an action returns. */
    go(app: AppKey, path: string): void;
    watch(app: AppKey, fn: (path: string) => void): Stop;
  };
  theme: { watch(fn: (tokens: Record<string, string>) => void): Stop };
}

export type PickedFile = { kind: 'upload'; file: File } | { kind: 'stored'; fileId: string };

export interface RunOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total?: number) => void;
  /** Called once when the action ends. `error` has the code `cancelled` if it was aborted. */
  onSettled?: (error?: SdkError) => void;
}

export interface Core {
  apps: {
    list(): Promise<AppInfo[]>;
    /** The `Sdk` bound to this app. */
    sdk(app: AppKey): Promise<Sdk>;
    /** Internal apps with a screen only. Loads the app's code on first use. */
    loadUi(app: AppKey): Promise<UiEntry>;
    /**
     * Plugins only. Puts the sandboxed frame into `container`; calling the result removes it.
     * Rejects with `unsupported` if this browser cannot contain a plugin.
     */
    mountPlugin(app: AppKey, container: HTMLElement): Promise<Stop>;
    /**
     * Deletes the app's records and its access to files. The app stays installed. `everywhere`
     * deletes them on the devices this one syncs with too, and rejects with `denied` while the app
     * is paused. Otherwise a device with links pauses the app, so the records stay away.
     */
    clearData(app: AppKey, options?: { everywhere?: boolean }): Promise<void>;
  };
  plugins: {
    /** The developer setting. While off, which is the default, every `offer` rejects with `denied`. */
    installAllowed(): Promise<boolean>;
    /** Turning it off leaves installed plugins running. */
    setInstallAllowed(allowed: boolean): Promise<void>;
    /**
     * Each `offer` call fetches and hashes the code but changes nothing. `accept` installs exactly
     * what was offered, after the user has seen its permissions.
     */
    offerInstall(manifestUrl: string): Promise<PluginOffer>;
    /** Undefined when the plugin is up to date. */
    offerUpdate(app: AppKey): Promise<PluginOffer | undefined>;
    /** Moving a plugin to another URL carries its data over, so the user must approve. */
    offerMove(app: AppKey, manifestUrl: string): Promise<PluginOffer>;
    accept(offerId: string): Promise<AppKey>;
    decline(offerId: string): Promise<void>;
    remove(app: AppKey, options: { deleteData: boolean; everywhere?: boolean }): Promise<void>;
  };
  actions: {
    /** Actions that accept all of these types, for dropped files and the command palette. */
    matching(mimes: string[]): Promise<ActionChoice[]>;
    /** Gives the target access to delivered files and follows the `open` route it returns. */
    run(choice: ActionChoice, items: Item[], options?: RunOptions): Promise<ActionResult>;
  };
  files: {
    list(): Promise<StoredFile[]>;
    /** Files that no app can reach. */
    unused(): Promise<StoredFile[]>;
    /** Stores a file opened or dropped on the shell. No app can reach it until it is delivered. */
    add(file: File): Promise<FileInfo>;
    read(id: string): Promise<Blob>;
    /** Erases content. Rejects with `denied`, erasing nothing, if any of them is in use. */
    deleteUnused(ids: string[]): Promise<void>;
  };
  storage: {
    usage(): Promise<StorageUsage>;
    persistence(): Promise<Persistence>;
    requestPersistence(): Promise<Persistence>;
  };
  backup: {
    export(passphrase: string): Promise<Blob>;
    /**
     * Reads a backup or a sync file without changing anything. Rejects with `denied` for a wrong
     * passphrase, `invalid` for a damaged file, and `unsupported` for replacing with a sync file.
     */
    preview(file: Blob, passphrase: string, mode: RestoreMode): Promise<RestorePreview>;
    restore(previewId: string): Promise<void>;
    discard(previewId: string): Promise<void>;
  };
  sync: {
    status(): Promise<SyncStatus>;
    /** Off closes all connections and keeps the links. */
    setEnabled(enabled: boolean): Promise<void>;
    /** What other devices call this one. */
    setDeviceName(name: string): Promise<void>;
    /** While paused, the app's data neither leaves nor arrives. */
    setPaused(app: AppKey, paused: boolean): Promise<void>;
    /**
     * On the device that shows the code. `confirm` is called when another device enters it. `done`
     * rejects with a message for the user, or `cancelled` after the signal.
     */
    offerLink(options: {
      network?: NetworkOptions;
      signal: AbortSignal;
      confirm(device: { name: string }): Promise<boolean>;
    }): Promise<LinkOffer>;
    /** On the other device. Needs the same relays. */
    acceptLink(
      code: string,
      options: { network?: NetworkOptions; signal: AbortSignal },
    ): Promise<LinkInfo>;
    /** Data that was synced stays on both. */
    unlink(id: string): Promise<void>;
    /**
     * An encrypted file with everything that syncs, for another device to restore. Without
     * `content`, files are listed there but cannot be read until another sync brings them.
     */
    exportFile(passphrase: string, options: { content: boolean }): Promise<Blob>;
  };
  /** Addresses shown beside the apps. They get no data and are never contacted. */
  websites: {
    /** By name. */
    list(): Promise<Website[]>;
    /** Without `id`, adds one. Rejects with `invalid` and a message for the user. */
    save(site: WebsiteInput): Promise<string>;
    /** On the devices this one syncs with too. */
    remove(id: string): Promise<void>;
  };
  /** What AI runs on. Models never sync and are never in a backup. */
  models: {
    list(): Promise<ModelState[]>;
    /**
     * Contacts the model's host, and nothing else does. Required parts are always included.
     * `acceptLicence` is needed when the model has `licence.accept`. A connection that breaks
     * rejects with `network`, and the next call goes on from the files that are complete.
     */
    download(
      id: string,
      options: {
        parts: string[];
        acceptLicence?: boolean;
        signal?: AbortSignal;
        onProgress?: (done: number, total: number) => void;
      },
    ): Promise<void>;
    /** Without `parts`, all of it. Also ends its download and its jobs. */
    remove(id: string, parts?: string[]): Promise<void>;
    /** Rejects with `invalid` if the model is not ready. */
    choose(task: ModelTask, id: string): Promise<void>;
  };
  conflicts(): Promise<Conflict[]>;
  held(): Promise<HeldRecord[]>;
  /** Across all apps. */
  search(text: string, options?: { limit?: number }): Promise<Hit[]>;
  /** Says which lists are out of date, including after changes from another tab. */
  watch(fn: (topic: CoreTopic) => void): Stop;
}

export type { IceServer } from '@sandook/sync';

/** Left out, both are the defaults. */
export interface NetworkOptions {
  relays?: string[];
  iceServers?: IceServer[];
}

export interface LinkInfo {
  id: string;
  /** The other device's. */
  name: string;
  lastSynced?: number;
  received?: Received;
}

/** What last arrived over a link, added up for one connection. */
export interface Received {
  at: number;
  apps: { app: AppKey; name: string; added: number; changed: number; removed: number }[];
}

export interface LinkOffer {
  code: string;
  expiresAt: number;
  done: Promise<LinkInfo>;
}

export interface SyncStatus {
  enabled: boolean;
  device: { id: string; name: string };
  paused: AppKey[];
  links: (LinkInfo & ConnectionStatus)[];
  /** Content still to come. */
  files: FileStatus;
}

export type CoreTopic = 'apps' | 'files' | 'storage' | 'records' | 'sync' | 'websites' | 'models';

/** A model the shell offers. Its files come from `source`. */
export interface ModelInfo {
  id: string;
  name: string;
  task: ModelTask;
  /** What it is good and bad at. */
  description: string;
  /** `accept` is what the user has to agree to first. */
  licence: { name: string; url: string; accept?: string };
  source: string;
  /** Such as languages. The model does not run without the required ones. */
  parts: { id: string; name: string; bytes: number; required: boolean; suggested?: boolean }[];
}

export interface ModelState extends ModelInfo {
  /** An `outdated` model is not used until it is downloaded again. */
  status: 'none' | 'downloading' | 'ready' | 'outdated';
  /** The IDs of its parts that are here. */
  downloaded: string[];
  /** On this device, including an unfinished download. */
  bytes: number;
  /** The one its task uses. */
  chosen: boolean;
  /** In memory, in this tab. */
  loaded: boolean;
}

export type { ModelTask };

export interface Website {
  id: string;
  name: string;
  /** `http` or `https`. */
  url: string;
  category?: Category;
  /** A PNG or SVG data URL. */
  icon?: string;
}

export type WebsiteInput = Omit<Website, 'id'> & { id?: string };

export interface AppInfo {
  key: AppKey;
  source: 'internal' | 'plugin';
  manifest: Manifest;
  iconUrl?: string;
  state: AppState;
}

export type AppState =
  | { status: 'ready' }
  | { status: 'migrating' }
  | { status: 'failed'; reason: string }
  /** This browser cannot contain the plugin, so it will not run. */
  | { status: 'unsupported' };

export interface PluginOffer {
  id: string;
  kind: 'install' | 'update' | 'move';
  key: AppKey;
  manifest: Manifest;
  /** Permissions the user has not approved for this plugin yet. */
  addedPermissions: Permission[];
  /** Hosts in the manifest's `network` that are new, or that now have another reason. */
  hostChanges: Record<string, 'added' | 'changed'>;
  /** Manifest keys this version does not know, and left out. */
  ignored?: string[];
}

export interface ActionChoice {
  app: AppKey;
  appName: string;
  action: ActionSpec;
}

export interface StoredFile extends FileInfo {
  apps: AppKey[];
}

export interface StorageUsage {
  usedBytes: number;
  quotaBytes: number;
  /** Includes apps that are not installed but still have data here. */
  apps: {
    app: AppKey;
    name: string;
    installed: boolean;
    records: number;
    recordBytes: number;
    fileBytes: number;
  }[];
  unusedFileBytes: number;
  modelBytes: number;
}

export type Persistence = 'persisted' | 'not-persisted' | 'unsupported';

/** `replace` wipes this device first. A later sync can bring back newer data from other devices. */
export type RestoreMode = 'merge' | 'replace';

export interface RestorePreview {
  id: string;
  /** A sync file can only be merged. */
  kind: 'backup' | 'sync';
  mode: RestoreMode;
  createdAt: number;
  apps: {
    app: AppKey;
    name: string;
    installed: boolean;
    added: number;
    changed: number;
    removed: number;
    conflicts: number;
    held: number;
  }[];
  files: { added: number; bytes: number };
}

export interface RecordRef {
  app: AppKey;
  appName: string;
  collection: string;
  id: string;
}

export interface Conflict extends RecordRef {
  title: string;
  /** Where the app shows the record, if its collection declares a search route. */
  route?: string;
  versions: number;
}

/** A change that is kept but not applied. */
export interface HeldRecord extends RecordRef {
  reason:
    | { kind: 'clock-ahead'; deviceId: string; deviceName?: string; appliesAt: number }
    | { kind: 'newer-version'; version: number }
    | { kind: 'invalid'; problems: string[] };
}
