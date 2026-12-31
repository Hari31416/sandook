import type { AppInfo } from '@sandook/core';
import { cn } from '@sandook/ui';
import { useState, type ReactNode } from 'react';
import { safeIconUrl } from '../format';

/** Geometric steel hasp mark representing the latch of a sheet-metal trunk. */
export function SandookMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className={cn('h-5 w-5 shrink-0', className)}
    >
      <rect x="2.5" y="6" width="19" height="13.5" />
      <line x1="2.5" y1="10.5" x2="21.5" y2="10.5" />
      <rect x="9.5" y="8.5" width="5" height="5.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="11.75" r="0.9" fill="var(--sandook-enamel)" stroke="none" />
    </svg>
  );
}

/**
 * Renders a plugin or internal app icon strictly as an `<img>`.
 * Returns null when no safe icon URL is supplied so the UI stays free of decorative letter tiles.
 */
export function AppIcon({
  app,
  size = 'sm',
  className,
  fallback = null,
}: {
  app: Pick<AppInfo, 'iconUrl' | 'manifest'>;
  size?: 'sm' | 'md';
  className?: string;
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const src = safeIconUrl(app.iconUrl);
  if (!src || failed) return fallback;

  const dim = size === 'sm' ? 20 : 28;
  return (
    <img
      src={src}
      alt=""
      width={dim}
      height={dim}
      onError={() => setFailed(true)}
      className={cn(
        'shrink-0 rounded-sm border border-border object-cover',
        size === 'sm' ? 'h-5 w-5' : 'h-7 w-7',
        className,
      )}
    />
  );
}
