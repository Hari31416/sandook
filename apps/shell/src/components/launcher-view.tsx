import type { AppInfo } from '@sandook/core';
import { Badge, Button, cn } from '@sandook/ui';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ShellRoute } from '../types';
import { AppIcon, getAppPalette, SandookMark } from './brand-mark';

export function LauncherView({
  apps,
  loading,
  error,
  hasData,
  onRetry,
  onNavigate,
}: {
  apps: AppInfo[];
  loading: boolean;
  error: string | undefined;
  hasData: boolean;
  onRetry: () => void;
  onNavigate: (route: ShellRoute) => void;
}) {
  const [showLoading, setShowLoading] = useState(false);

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
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">Apps</h1>
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-destructive/35 bg-destructive-soft p-5 text-sm text-destructive shadow-[var(--sandook-shadow-sm)]"
        >
          <p className="font-medium">{error}</p>
          <div>
            <Button variant="outline" onClick={onRetry}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (loading && apps.length === 0) {
    if (!showLoading) return null;
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4" aria-live="polite">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">Apps</h1>
        <p className="text-sm text-muted-foreground">Opening your trunk...</p>
      </div>
    );
  }

  if (apps.length === 0 && !hasData) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-6 pt-8 text-center sm:pt-14 animate-[sandook-pop-in_320ms_cubic-bezier(0.22,1,0.36,1)]">
        <div className="relative flex h-24 w-24 items-center justify-center rounded-xl border border-border bg-card shadow-[var(--sandook-shadow-md)]">
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-xl bg-gradient-to-br from-primary-soft/80 via-transparent to-warning-soft/70"
          />
          <SandookMark className="relative h-12 w-12" />
        </div>
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
            Your trunk is empty
          </h1>
          <p className="max-w-md text-[15px] leading-relaxed text-muted-foreground">
            Sandook holds small apps that share files, models and search on this device. Nothing
            leaves the device unless you turn on a feature that says so.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button size="lg" onClick={() => onNavigate({ view: 'settings', tab: 'backup' })}>
            Restore a backup
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => onNavigate({ view: 'settings', tab: 'plugins' })}
          >
            Plugin settings
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8">
      <header className="flex flex-col gap-2">
        <div className="inline-flex w-fit items-center gap-2 rounded-full border border-border bg-card/85 px-3 py-1 text-xs font-semibold text-muted-foreground shadow-[var(--sandook-shadow-xs)] backdrop-blur-xs">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-primary" />
          <span>संदूक · Kept on this device</span>
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">Apps</h1>
        <p className="max-w-xl text-[15px] text-muted-foreground">
          Your personal shelf of everyday tools, tucked neatly right here.
        </p>
      </header>

      <div
        className={cn(
          'grid grid-cols-1 gap-4 sm:gap-5',
          apps.length === 1
            ? 'max-w-md'
            : apps.length === 2
              ? 'sm:grid-cols-2 max-w-3xl'
              : 'sm:grid-cols-2 lg:grid-cols-3',
        )}
      >
        {apps.map((app, index) => {
          const state = app.state;
          const palette = getAppPalette(app.manifest.id || app.manifest.name);
          const statusLabel =
            state.status === 'migrating'
              ? 'Migrating'
              : state.status === 'failed'
                ? 'Failed'
                : state.status === 'unsupported'
                  ? 'Unsupported browser'
                  : undefined;

          return (
            <button
              key={app.key}
              type="button"
              onClick={() => onNavigate({ view: 'app', appKey: app.key, path: '/' })}
              style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
              className="group relative flex min-h-40 flex-col items-start justify-between gap-5 overflow-hidden rounded-lg border border-border bg-card p-6 text-left shadow-[var(--sandook-shadow-sm)] transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-border-strong hover:shadow-[var(--sandook-shadow-md)] active:translate-y-0 active:scale-[0.99] cursor-pointer animate-[sandook-pop-in_320ms_cubic-bezier(0.22,1,0.36,1)_both] [@media(pointer:coarse)]:min-h-36"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b to-transparent opacity-65 transition-opacity duration-200 group-hover:opacity-100',
                  palette.wash,
                )}
              />

              <div className="relative flex w-full items-start justify-between gap-3">
                <AppIcon
                  app={app}
                  size="lg"
                  className="transition-transform duration-200 ease-out group-hover:-rotate-3 group-hover:scale-105"
                />
                {statusLabel ? (
                  <Badge
                    variant={
                      state.status === 'migrating'
                        ? 'accent'
                        : state.status === 'failed'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {statusLabel}
                  </Badge>
                ) : app.source === 'plugin' ? (
                  <Badge variant="neutral">Plugin</Badge>
                ) : null}
              </div>

              <div className="relative flex w-full flex-col gap-1">
                <span className="text-lg font-bold leading-snug tracking-tight text-foreground">
                  {app.manifest.name}
                </span>
                {app.manifest.description ? (
                  <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                    {app.manifest.description}
                  </p>
                ) : null}
                {state.status === 'failed' ? (
                  <p className="mt-1 text-xs font-medium text-destructive">{state.reason}</p>
                ) : state.status === 'unsupported' ? (
                  <p className="mt-1 text-xs font-medium text-warning">
                    This browser cannot isolate this plugin, so it will not run.
                  </p>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
