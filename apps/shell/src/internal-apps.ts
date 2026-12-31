import type { InternalApp } from '@sandook/core';
import notesManifest from '@sandook/notes/manifest.json';

/**
 * The only module in the shell allowed to name internal apps.
 * Add each app's manifest and lazy `import()` loaders here so opening the shell
 * never downloads any app's code.
 */
export const internalApps: InternalApp[] = [
  {
    manifest: notesManifest,
    loadUi: async () => (await import('@sandook/notes/ui')).default,
    loadLogic: async () => (await import('@sandook/notes/logic')).default,
  },
];
