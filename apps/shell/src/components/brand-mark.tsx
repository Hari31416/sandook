import type { AppInfo } from '@sandook/core';
import { cn } from '@sandook/ui';
import { Package } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { safeIconUrl } from '../format';

export interface AppPalette {
  tone: string;
  tile: string;
  wash: string;
}

const APP_TONES = [
  'app-tone-coral',
  'app-tone-marigold',
  'app-tone-sage',
  'app-tone-lagoon',
  'app-tone-berry',
  'app-tone-indigo',
] as const;

const SHARED_TILE = 'bg-[var(--tone-bg)] text-[var(--tone-fg)] border-[var(--tone-border)]';
const SHARED_WASH = 'from-[var(--tone-wash)]';

/** Picks a stable warm color palette for an app so each card feels distinct and personal. */
export function getAppPalette(seed: string): AppPalette {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const tone = APP_TONES[hash % APP_TONES.length] ?? 'app-tone-coral';
  return {
    tone,
    tile: `${tone} ${SHARED_TILE}`,
    wash: `${tone} ${SHARED_WASH}`,
  };
}

function appGlyph(name: string): string | undefined {
  const first = Array.from(name.trim())[0];
  if (!first) return undefined;
  return /[\p{L}\p{N}]/u.test(first) ? first.toUpperCase() : undefined;
}

/** Playful rounded keepsake trunk mark with a coral lid and golden brass clasp. */
export function SandookMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={cn('h-6 w-6 shrink-0', className)}
    >
      <rect x="2.5" y="9" width="23" height="14.5" rx="4" fill="#c84624" />
      <path
        d="M2.5 11.2C2.5 7.77583 5.27583 5 8.7 5H19.3C22.7242 5 25.5 7.77583 25.5 11.2V12.5H2.5V11.2Z"
        fill="#e6643e"
      />
      <rect x="2.5" y="12" width="23" height="1.5" fill="#9c2f14" fillOpacity="0.45" />
      <path
        d="M8.5 7.4H19.5"
        stroke="#ffd8c7"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />
      <circle cx="6.2" cy="18.8" r="1.15" fill="#f6c762" fillOpacity="0.9" />
      <circle cx="21.8" cy="18.8" r="1.15" fill="#f6c762" fillOpacity="0.9" />
      <rect x="10.5" y="9.8" width="7" height="6.8" rx="2.1" fill="#f4b73d" />
      <rect
        x="10.5"
        y="9.8"
        width="7"
        height="6.8"
        rx="2.1"
        stroke="#b57409"
        strokeWidth="0.9"
        strokeOpacity="0.4"
      />
      <circle cx="14" cy="13.2" r="1.15" fill="#241b15" />
    </svg>
  );
}

/**
 * Renders a plugin or internal app icon safely as an `<img>`.
 * Falls back to a friendly tinted squircle badge so apps feel personal in the launcher and sidebar.
 */
export function AppIcon({
  app,
  size = 'sm',
  className,
  fallback,
}: {
  app: Pick<AppInfo, 'iconUrl' | 'manifest'>;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const src = safeIconUrl(app.iconUrl);

  const dims =
    size === 'lg'
      ? { px: 48, box: 'h-12 w-12 rounded-md text-xl', icon: 'h-5 w-5' }
      : size === 'md'
        ? { px: 36, box: 'h-9 w-9 rounded-sm text-base', icon: 'h-4 w-4' }
        : { px: 24, box: 'h-6 w-6 rounded-[7px] text-xs', icon: 'h-3.5 w-3.5' };

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        width={dims.px}
        height={dims.px}
        onError={() => setFailed(true)}
        className={cn(
          'shrink-0 border border-border/80 bg-card object-cover shadow-[var(--sandook-shadow-xs)]',
          dims.box,
          className,
        )}
      />
    );
  }

  if (fallback !== undefined) {
    return fallback;
  }

  const palette = getAppPalette(app.manifest.id || app.manifest.name);
  const glyph = appGlyph(app.manifest.name);

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center border font-bold leading-none select-none shadow-[var(--sandook-shadow-xs)]',
        dims.box,
        palette.tile,
        className,
      )}
    >
      {glyph ?? <Package className={dims.icon} />}
    </span>
  );
}
