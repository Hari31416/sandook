import { SdkError, type Permission } from '@sandook/sdk';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${UNITS[unit]}`;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function formatDateTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return 'Unknown time';
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

export function formatDateSlug(timestamp: number = Date.now()): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shortDeviceId(deviceId: string): string {
  if (deviceId.length <= 16) return deviceId;
  return `${deviceId.slice(0, 8)}...${deviceId.slice(-4)}`;
}

const MIME_LABELS: Readonly<Record<string, string>> = {
  'application/pdf': 'PDF',
  'text/plain': 'Text',
  'text/markdown': 'Markdown',
  'text/html': 'HTML',
  'text/csv': 'CSV',
  'application/json': 'JSON',
  'image/jpeg': 'JPEG image',
  'image/png': 'PNG image',
  'image/webp': 'WebP image',
  'image/svg+xml': 'SVG image',
  'image/*': 'Image',
  'text/*': 'Text',
  'audio/*': 'Audio',
  'video/*': 'Video',
  'application/octet-stream': 'File',
};

/** Turns a MIME type into a plain label for dialogs. */
export function formatMimeLabel(mime: string): string {
  const clean = (mime.split(';')[0] ?? '').trim().toLowerCase();
  const known = MIME_LABELS[clean];
  if (known) return known;
  if (clean.startsWith('image/')) return 'Image';
  if (clean.startsWith('text/')) return 'Text';
  if (clean.startsWith('audio/')) return 'Audio';
  if (clean.startsWith('video/')) return 'Video';
  return 'File';
}

const PERMISSION_LABELS: Readonly<Record<Permission, { title: string; detail: string }>> = {
  'search.all': {
    title: 'Search all apps',
    detail: 'Read matching titles and snippets across every installed app.',
  },
  'ai.ocr': {
    title: 'Read text from images and PDFs',
    detail: 'Send files it can access to the model you pick for text extraction.',
  },
  'ai.embed': {
    title: 'Create search embeddings',
    detail: 'Send text to the embedding model you pick.',
  },
  'ai.generate': {
    title: 'Generate text',
    detail: 'Send prompts to the language model you pick.',
  },
};

export function describePermission(permission: Permission): { title: string; detail: string } {
  return PERMISSION_LABELS[permission];
}

export function errorMessage(error: unknown, fallback = 'The operation failed.'): string {
  if (error instanceof SdkError) {
    if (error.message && error.message !== error.code) return error.message;
    switch (error.code) {
      case 'denied':
        return 'Permission denied.';
      case 'invalid':
        return 'The input is not valid.';
      case 'not-found':
        return 'The requested item was not found.';
      case 'stale':
        return 'The record changed since it was read. Reload and try again.';
      case 'not-here':
        return 'This file is on another device and has not arrived here yet.';
      case 'quota':
        return 'Storage is full.';
      case 'cancelled':
        return 'Cancelled.';
      case 'unsupported':
        return 'This browser does not support this feature.';
      case 'internal':
        return fallback;
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

/** Rejects unsafe URL schemes for plugin icons rendered in `<img>` elements. */
export function safeIconUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/')) return trimmed;
  if (!URL.canParse(trimmed)) return undefined;
  const parsed = new URL(trimmed);
  // How core hands over an installed plugin's icon, and how the build inlines an internal app's.
  if (/^data:image\/(svg\+xml|png)(;base64)?,/.test(trimmed)) return trimmed;
  if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'blob:') {
    return parsed.href;
  }
  return undefined;
}

export function isApplePlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
}

/** Browsers decide this themselves, often without asking, so a refusal has to be said out loud. */
export const PERSISTENCE_REFUSED =
  'The browser said no for now. It decides this by itself, and may agree once you have used Sandook for a while. Until then, a backup keeps your data safe.';
