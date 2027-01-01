// Where installed plugins are kept. Core provides the durable version.
import type { Manifest, Permission } from '@sandook/sdk';
import type { AppKey } from '../core.js';

export type PluginFileName = 'ui' | 'logic' | 'icon';

export type PluginFiles = Partial<Record<PluginFileName, Uint8Array<ArrayBuffer>>>;

export interface InstalledPlugin {
  /** The manifest URL. */
  key: AppKey;
  /** Its `network` needs no list of grants: only an offer the user accepted replaces it. */
  manifest: Manifest;
  /** Permissions the user approved. */
  grants: Permission[];
  /** SHA-256 of each stored file, in hex. */
  hashes: Partial<Record<PluginFileName, string>>;
}

export interface PluginStore {
  installAllowed(): Promise<boolean>;
  setInstallAllowed(allowed: boolean): Promise<void>;
  list(): Promise<InstalledPlugin[]>;
  get(key: AppKey): Promise<InstalledPlugin | undefined>;
  files(key: AppKey): Promise<PluginFiles | undefined>;
  /**
   * Writes the plugin and its files together, replacing any under the same key. `movedFrom` is the
   * key it moves from: a durable store notes the move in the same write.
   */
  save(plugin: InstalledPlugin, files: PluginFiles, movedFrom?: AppKey): Promise<void>;
  delete(key: AppKey): Promise<void>;
}

export function memoryPluginStore(): PluginStore {
  const plugins = new Map<AppKey, { plugin: InstalledPlugin; files: PluginFiles }>();
  let allowed = false;
  return {
    installAllowed: async () => allowed,
    setInstallAllowed: async (value) => void (allowed = value),
    list: async () => [...plugins.values()].map(({ plugin }) => structuredClone(plugin)),
    get: async (key) => structuredClone(plugins.get(key)?.plugin),
    files: async (key) => structuredClone(plugins.get(key)?.files),
    save: async (plugin, files) => void plugins.set(plugin.key, structuredClone({ plugin, files })),
    delete: async (key) => void plugins.delete(key),
  };
}
