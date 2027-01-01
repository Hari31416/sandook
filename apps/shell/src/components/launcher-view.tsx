import type { AppInfo, AppKey } from '@sandook/core';
import { Button, cn } from '@sandook/ui';
import { ExternalLink, FileUp, Pin, Plus, RefreshCw, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { greeting } from '../personal';
import { shelve } from '../shelves';
import type { ShellRoute } from '../types';
import { NEW_TAB, type Tile } from '../websites';
import { AppLabel, SandookMark } from './brand-mark';

const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] sm:gap-4';
const COMPACT_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3';

const today = () =>
  new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(
    new Date(),
  );

function StatusLine({ state }: { state: AppInfo['state'] }) {
  switch (state.status) {
    case 'ready':
      return null;
    case 'migrating':
      return <p className="text-sm font-medium text-primary">Updating its records</p>;
    case 'failed':
      return <p className="text-sm font-medium text-destructive">{state.reason}</p>;
    case 'unsupported':
      return (
        <p className="text-sm font-medium text-warning">
          This browser cannot isolate this plugin, so it will not run.
        </p>
      );
  }
}

function OpensInNewTab() {
  return (
    <>
      <ExternalLink className="ml-1.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
      <span className="sr-only"> (opens in a new tab)</span>
    </>
  );
}

function AppCard({
  app,
  pinned,
  compact,
  index,
  onOpen,
  onTogglePin,
}: {
  app: Tile;
  pinned: boolean;
  /** A row instead of a poster, for shelves of many. */
  compact: boolean;
  index: number;
  onOpen: () => void;
  onTogglePin: () => void;
}) {
  const { name, description } = app.manifest;
  const pinLabel = pinned ? `Unpin ${name}` : `Pin ${name}`;
  const card = {
    className: cn(
      'flex h-full w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-card text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-1 hover:shadow-[var(--sandook-shadow-md)] active:translate-y-0',
      !compact && 'flex-col',
      (app.state.status === 'failed' || app.state.status === 'unsupported') &&
        '[&>span:first-child]:grayscale',
    ),
    children: (
      <>
        <AppLabel
          key={app.iconUrl}
          app={app}
          small={compact}
          className={
            compact ? 'min-h-20 w-20 shrink-0 self-stretch' : 'h-28 w-full shrink-0 sm:h-34'
          }
        />
        <span
          className={cn(
            'flex min-w-0 flex-1 flex-col gap-0.5',
            compact ? 'justify-center py-2.5 pl-3.5 pr-11' : 'w-full px-4 pb-4 pt-3',
          )}
        >
          <span className="text-lg font-semibold leading-snug text-foreground">{name}</span>
          {description ? (
            <span className="line-clamp-2 text-[15px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
              {description}
              {app.url ? <OpensInNewTab /> : null}
            </span>
          ) : null}
          <StatusLine state={app.state} />
        </span>
      </>
    ),
  };
  return (
    <li
      style={{ animationDelay: `${Math.min(index, 10) * 35}ms` }}
      className="group relative animate-[sandook-pop-in_340ms_cubic-bezier(0.22,1,0.36,1)_both]"
    >
      {app.url ? (
        <a href={app.url} {...NEW_TAB} {...card} />
      ) : (
        <button type="button" onClick={onOpen} {...card} />
      )}
      <button
        type="button"
        aria-label={pinLabel}
        title={pinLabel}
        onClick={onTogglePin}
        className={cn(
          'absolute right-2.5 top-2.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-opacity duration-150 focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:opacity-100',
          compact ? 'bg-muted text-foreground' : 'bg-[#fff8e6] text-[#2b1420]',
          pinned ? 'opacity-100' : 'opacity-0',
        )}
      >
        <Pin className={cn('h-4 w-4', pinned && 'fill-current')} aria-hidden="true" />
      </button>
    </li>
  );
}

export function LauncherView({
  apps,
  loading,
  error,
  hasData,
  name,
  pinned,
  shortcutLabel,
  onRetry,
  onNavigate,
  onOpenPalette,
  onOpenFiles,
  onTogglePin,
}: {
  apps: Tile[];
  loading: boolean;
  error: string | undefined;
  hasData: boolean;
  name: string;
  pinned: readonly AppKey[];
  shortcutLabel: string;
  onRetry: () => void;
  onNavigate: (route: ShellRoute) => void;
  onOpenPalette: () => void;
  onOpenFiles: (files: File[]) => void;
  onTogglePin: (app: AppKey) => void;
}) {
  const [showLoading, setShowLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!loading) {
      setShowLoading(false);
      return;
    }
    const timer = window.setTimeout(() => setShowLoading(true), 180);
    return () => window.clearTimeout(timer);
  }, [loading]);

  if (error) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        <h1 className="font-display text-4xl text-foreground">Apps</h1>
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-lg bg-destructive-soft p-5 text-destructive"
        >
          <p className="font-medium">{error}</p>
          <Button variant="outline" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (loading && apps.length === 0) {
    if (!showLoading) return null;
    return (
      <p className="mx-auto w-full max-w-6xl text-muted-foreground" aria-live="polite">
        Opening your trunk...
      </p>
    );
  }

  if (apps.length === 0 && !hasData) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col items-start gap-6 pt-8 sm:pt-20 animate-[sandook-pop-in_340ms_cubic-bezier(0.22,1,0.36,1)]">
        <SandookMark className="h-24 w-24" />
        <div className="flex flex-col gap-3">
          <h1 className="font-display text-4xl leading-tight text-foreground sm:text-5xl">
            Your trunk is empty
          </h1>
          <p className="text-lg leading-relaxed text-muted-foreground">
            Sandook is a collection of small apps that share files, models and search on this
            device. Your data stays on this device unless you turn on a feature that sends it
            somewhere, and that feature will tell you so.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button size="lg" onClick={() => onNavigate({ view: 'settings', tab: 'plugins' })}>
            Add a plugin
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => onNavigate({ view: 'settings', tab: 'backup' })}
          >
            Restore a backup
          </Button>
        </div>
      </div>
    );
  }

  const shelves = shelve(apps, pinned);
  let index = 0;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10">
      <header className="flex flex-col gap-6">
        <div>
          <p className="text-muted-foreground">{today()}</p>
          <h1 className="font-display text-4xl leading-tight text-foreground sm:text-[52px]">
            {greeting(name, new Date().getHours())}
          </h1>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={onOpenPalette}
            className="flex h-14 min-w-0 shrink-0 cursor-text sm:shrink sm:flex-1 items-center gap-3 rounded-lg border-2 border-border bg-card px-4 text-left text-lg text-muted-foreground transition-colors hover:border-primary"
          >
            <Search className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">Find an app or anything inside one</span>
            <kbd className="hidden font-sans text-sm sm:inline">{shortcutLabel}</kbd>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-14 shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-lg border-2 border-dashed border-border-strong px-5 text-lg font-medium text-foreground transition-colors hover:border-primary hover:bg-primary-soft"
          >
            <FileUp className="h-5 w-5 text-primary" aria-hidden="true" />
            Open or drop a file
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            aria-label="Open files"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              // Cleared, so picking the same file again still counts as a change.
              event.target.value = '';
              if (files.length > 0) onOpenFiles(files);
            }}
          />
        </div>
      </header>

      <section aria-labelledby="apps-heading" className="flex flex-col gap-7">
        <div className="-mb-3 flex items-center justify-between gap-3">
          <h2 id="apps-heading" className="font-display text-2xl text-foreground">
            Apps
          </h2>
          <div className="-mr-3 flex flex-wrap justify-end">
            <Button
              variant="ghost"
              onClick={() => onNavigate({ view: 'settings', tab: 'websites' })}
            >
              <Plus aria-hidden="true" />
              Add a website
            </Button>
            <Button
              variant="ghost"
              onClick={() => onNavigate({ view: 'settings', tab: 'plugins' })}
            >
              <Plus aria-hidden="true" />
              Add a plugin
            </Button>
          </div>
        </div>
        {shelves.map((shelf) => (
          <div key={shelf.id} className="flex flex-col gap-3">
            {shelf.label ? (
              <h3 className="font-semibold text-muted-foreground">{shelf.label}</h3>
            ) : null}
            <ul className={shelf.compact ? COMPACT_GRID : GRID}>
              {shelf.apps.map((app) => (
                <AppCard
                  key={app.key}
                  app={app}
                  compact={shelf.compact}
                  index={index++}
                  pinned={pinned.includes(app.key)}
                  onOpen={() => onNavigate({ view: 'app', appKey: app.key, path: '/' })}
                  onTogglePin={() => onTogglePin(app.key)}
                />
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
