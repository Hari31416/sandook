import type { Manifest } from '@sandook/sdk';
import { cn } from '@sandook/ui';
import { Package } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { safeIconUrl } from '../format';

const LABEL_COLORS = [
  'label-pink',
  'label-yellow',
  'label-teal',
  'label-red',
  'label-purple',
  'label-blue',
  'label-leaf',
] as const;

const INK = 'var(--label-ink)';
const SPOT = 'var(--label-spot)';
const petals = (count: number, petal: ReactNode) =>
  Array.from({ length: count }, (_, i) => (
    <g key={i} transform={`rotate(${(360 / count) * i} 20 20)`}>
      {petal}
    </g>
  ));

/** Block prints. Each one fills a 40 by 40 tile that repeats without a seam. */
const PRINTS: readonly ReactNode[] = [
  // Flower
  <>
    {petals(8, <ellipse cx="20" cy="10.5" rx="3" ry="6" fill={INK} />)}
    <circle cx="20" cy="20" r="3.6" fill={SPOT} />
    <path
      d="M0-4 4 0 0 4-4 0zM40-4 44 0 40 4 36 0zM0 36 4 40 0 44-4 40zM40 36 44 40 40 44 36 40z"
      fill={SPOT}
    />
  </>,
  // Leaves
  <>
    <path d="M20 38C8 30 8 14 20 4c12 10 12 26 0 34z" fill={INK} />
    <path
      d="M20 34V12M20 22l5-5M20 22l-5-5M20 29l5-5M20 29l-5-5"
      stroke="var(--label-paper)"
      strokeWidth="1.6"
    />
    <circle cx="0" cy="20" r="3" fill={SPOT} />
    <circle cx="40" cy="20" r="3" fill={SPOT} />
  </>,
  // Waves
  <g fill="none" strokeWidth="3.4">
    <path d="M-10 6.7Q0-3.3 10 6.7T30 6.7T50 6.7" stroke={INK} />
    <path d="M-10 20Q0 10 10 20T30 20T50 20" stroke={SPOT} />
    <path d="M-10 33.3Q0 23.3 10 33.3T30 33.3T50 33.3" stroke={INK} />
  </g>,
  // Nested diamonds
  <>
    <path d="M20 1 39 20 20 39 1 20z" fill="none" stroke={INK} strokeWidth="2.6" />
    <path d="M20 9 31 20 20 31 9 20z" fill={INK} />
    <circle cx="20" cy="20" r="3.8" fill={SPOT} />
    <circle cx="0" cy="0" r="4" fill={SPOT} />
    <circle cx="40" cy="0" r="4" fill={SPOT} />
    <circle cx="0" cy="40" r="4" fill={SPOT} />
    <circle cx="40" cy="40" r="4" fill={SPOT} />
  </>,
  // Suns
  <>
    {petals(12, <path d="M18.3 9 20 2l1.7 7z" fill={INK} />)}
    <circle cx="20" cy="20" r="8.5" fill={SPOT} />
    <circle cx="20" cy="20" r="4" fill="var(--label-paper)" />
  </>,
  // Fish scales
  <g fill="none" stroke={INK} strokeWidth="2.6">
    <path d="M0 0a20 20 0 0 0 40 0M10 0a10 10 0 0 0 20 0" />
    <path d="M-20 20a20 20 0 0 0 40 0M20 20a20 20 0 0 0 40 0" />
    <path d="M-10 20a10 10 0 0 0 20 0M30 20a10 10 0 0 0 20 0" stroke={SPOT} />
  </g>,
  // Dots
  <>
    <circle cx="20" cy="20" r="7" fill={INK} />
    <circle cx="20" cy="20" r="2.8" fill={SPOT} />
    <circle cx="0" cy="0" r="7" fill={INK} />
    <circle cx="40" cy="0" r="7" fill={INK} />
    <circle cx="0" cy="40" r="7" fill={INK} />
    <circle cx="40" cy="40" r="7" fill={INK} />
    <circle cx="20" cy="0" r="2.4" fill={SPOT} />
    <circle cx="20" cy="40" r="2.4" fill={SPOT} />
    <circle cx="0" cy="20" r="2.4" fill={SPOT} />
    <circle cx="40" cy="20" r="2.4" fill={SPOT} />
  </>,
  // Lattice
  <>
    <path d="M0 0 40 40M40 0 0 40" stroke={INK} strokeWidth="2.6" />
    {petals(4, <circle cx="20" cy="14.5" r="4.6" fill={INK} />)}
    <circle cx="20" cy="20" r="3" fill={SPOT} />
    <path
      d="M20-5 25 0 20 5 15 0zM20 35 25 40 20 45 15 40zM0 15 5 20 0 25-5 20zM40 15 45 20 40 25 35 20z"
      fill={SPOT}
    />
  </>,
];

/** Which label an app gets. It depends only on the ID, so it never changes. */
export function labelFor(id: string): { color: string; print: number } {
  // FNV-1a. Its low and high bits are independent enough for two picks.
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0;
  }
  return {
    color: LABEL_COLORS[hash % LABEL_COLORS.length] ?? 'label-pink',
    print: (hash >>> 12) % PRINTS.length,
  };
}

function appGlyph(name: string): string | undefined {
  const first = Array.from(name.trim())[0];
  if (!first) return undefined;
  return /[\p{L}\p{N}]/u.test(first) ? first.toUpperCase() : undefined;
}

interface IconApp {
  iconUrl?: string;
  manifest: Pick<Manifest, 'id' | 'name'>;
}

/** The trunk: marigold with a pink band. It has to read on every paint. */
export function SandookMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true" className={cn('h-6 w-6 shrink-0', className)}>
      <path d="M2 11.5C2 7.4 5 4.5 9 4.5h10c4 0 7 2.9 7 7V13H2z" fill="#ffd97f" />
      <path d="M2 13h24v8.5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" fill="#ffc23d" />
      <path d="M2 12h24v2.6H2z" fill="#d3246c" />
      <path
        d="M6.2 4.95a8 8 0 0 1 2.6-.45V23.5H6.2zM19.2 4.5a8 8 0 0 1 2.6.45V23.5h-2.6z"
        fill="#d3246c"
      />
      <rect x="11" y="10" width="6" height="7" rx="1.6" fill="#fff6dd" />
      <circle cx="14" cy="13" r="1.2" fill="#3a1030" />
      <path d="M13.4 13h1.2v2.4h-1.2z" fill="#3a1030" />
    </svg>
  );
}

/** An app's or website's own icon as an `<img>`, or else the first letter of its name on its label. */
export function AppIcon({
  app,
  size = 'sm',
  className,
  fallback,
}: {
  app: IconApp;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const src = safeIconUrl(app.iconUrl);

  const dims =
    size === 'lg'
      ? { px: 48, box: 'h-12 w-12 rounded-md text-2xl', icon: 'h-5 w-5' }
      : size === 'md'
        ? { px: 36, box: 'h-9 w-9 rounded-sm text-lg', icon: 'h-4 w-4' }
        : { px: 24, box: 'h-6 w-6 rounded-[6px] text-sm', icon: 'h-3.5 w-3.5' };

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        width={dims.px}
        height={dims.px}
        onError={() => setFailed(true)}
        className={cn('shrink-0 bg-card object-cover', dims.box, className)}
      />
    );
  }

  if (fallback !== undefined) return fallback;

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center bg-[var(--label-paper)] font-display font-normal leading-none text-[var(--label-on)]',
        labelFor(app.manifest.id).color,
        dims.box,
        className,
      )}
    >
      {appGlyph(app.manifest.name) ?? <Package className={dims.icon} />}
    </span>
  );
}

/** The printed front of an app's box: its pattern, with its icon or letter on a seal. */
export function AppLabel({
  app,
  small = false,
  className,
}: {
  app: IconApp;
  small?: boolean;
  className?: string;
}) {
  const patternId = useId();
  const { color, print } = labelFor(app.manifest.id);
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative flex items-center justify-center overflow-hidden bg-[var(--label-paper)]',
        color,
        className,
      )}
    >
      <svg className="absolute inset-0 h-full w-full">
        <defs>
          <pattern id={patternId} width="40" height="40" patternUnits="userSpaceOnUse">
            {PRINTS[print]}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
      <span
        className={cn(
          'relative flex items-center justify-center rounded-full bg-[#fff8e6] transition-transform duration-300 ease-out group-hover:-rotate-8 group-hover:scale-106',
          small
            ? 'h-11 w-11 shadow-[0_0_0_3px_var(--label-paper)]'
            : 'h-19 w-19 shadow-[0_0_0_4px_var(--label-paper),0_0_0_6px_#fff8e6]',
        )}
      >
        <AppIcon
          app={app}
          size={small ? 'sm' : 'lg'}
          className={cn(
            'bg-transparent text-[#2b1420]',
            small ? 'text-[26px]' : 'text-[44px] [&_svg]:h-8 [&_svg]:w-8',
          )}
        />
      </span>
    </span>
  );
}
