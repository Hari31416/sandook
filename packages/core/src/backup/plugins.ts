// Plugin installs in a backup. The plugins part of core supplies the storage.
import { parseManifest } from '@sandook/sdk';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isJsonObject } from '../json.js';
import type { InstalledPlugin, PluginFiles, PluginStore } from '../plugins/store.js';
import { damaged } from './format.js';

export type PluginBackup = Pick<PluginStore, 'list' | 'files' | 'save' | 'delete'>;

export interface PluginInstall {
  plugin: InstalledPlugin;
  files: PluginFiles;
}

/** As large as a download may be. */
export const FILE_LIMITS = {
  ui: 10 * 1024 * 1024,
  logic: 10 * 1024 * 1024,
  icon: 256 * 1024,
};

/**
 * Checks an install read from a backup as a download would be checked: the URL, the manifest, the
 * grants and the hash of every file. Stated hashes are only compared, never trusted.
 */
export function checkInstall(input: unknown, files: PluginFiles): PluginInstall {
  const invalid = () => damaged('this backup holds a plugin that is not valid');
  if (!isJsonObject(input)) throw invalid();
  const { key, manifest, grants, hashes } = input as Record<string, unknown>;

  let url: URL;
  try {
    url = new URL(key as string);
  } catch {
    throw invalid();
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw invalid();
  const parsed = parseManifest(manifest);
  if (!parsed.ok) throw invalid();

  const asked: readonly unknown[] = parsed.manifest.permissions ?? [];
  if (!Array.isArray(grants) || !grants.every((grant) => asked.includes(grant))) throw invalid();

  if (!isJsonObject(hashes)) throw invalid();
  const names = Object.keys(files) as (keyof PluginFiles)[];
  const stated = hashes as Record<string, unknown>;
  if (Object.keys(stated).length !== names.length) throw invalid();
  for (const name of names) {
    if (stated[name] !== bytesToHex(sha256(files[name] as Uint8Array))) throw invalid();
  }
  return {
    plugin: {
      key: key as string,
      manifest: parsed.manifest,
      grants: grants as InstalledPlugin['grants'],
      hashes: stated as InstalledPlugin['hashes'],
    },
    files,
  };
}

export async function installs(source: PluginBackup): Promise<PluginInstall[]> {
  const found: PluginInstall[] = [];
  for (const plugin of await source.list()) {
    found.push({ plugin, files: (await source.files(plugin.key)) ?? {} });
  }
  return found;
}
