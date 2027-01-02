import type { InternalApp } from '@sandook/core';
import imageToolsIcon from '@sandook/image-tools/icon.svg';
import imageToolsManifest from '@sandook/image-tools/manifest.json';
import notesIcon from '@sandook/notes/icon.svg';
import notesManifest from '@sandook/notes/manifest.json';
import pdfToolsIcon from '@sandook/pdf-tools/icon.svg';
import pdfToolsManifest from '@sandook/pdf-tools/manifest.json';
import scanIcon from '@sandook/scan/icon.svg';
import scanManifest from '@sandook/scan/manifest.json';

/**
 * The only module in the shell allowed to name internal apps.
 * Add each app's manifest, icon and lazy `import()` loaders here so opening the shell
 * never downloads any app's code.
 */
export const internalApps: InternalApp[] = [
  {
    manifest: notesManifest,
    iconUrl: notesIcon,
    loadUi: async () => (await import('@sandook/notes/ui')).default,
    loadLogic: async () => (await import('@sandook/notes/logic')).default,
  },
  {
    manifest: scanManifest,
    iconUrl: scanIcon,
    loadUi: async () => (await import('@sandook/scan/ui')).default,
    loadLogic: async () => (await import('@sandook/scan/logic')).default,
  },
  {
    manifest: pdfToolsManifest,
    iconUrl: pdfToolsIcon,
    loadUi: async () => (await import('@sandook/pdf-tools/ui')).default,
    loadLogic: async () => (await import('@sandook/pdf-tools/logic')).default,
  },
  {
    manifest: imageToolsManifest,
    iconUrl: imageToolsIcon,
    loadUi: async () => (await import('@sandook/image-tools/ui')).default,
    loadLogic: async () => (await import('@sandook/image-tools/logic')).default,
  },
];
