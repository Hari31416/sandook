import type { AppInfo } from '@sandook/core';
import { Badge, Button } from '@sandook/ui';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ShellRoute } from '../types';
import { AppIcon } from './brand-mark';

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
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Apps</h1>
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-md border border-destructive/40 bg-destructive-soft p-4 text-sm text-destructive"
        >
          <p>{error}</p>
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
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4" aria-live="polite">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Apps</h1>
        <p className="text-sm text-muted-foreground">Opening your trunk...</p>
      </div>
    );
  }

  if (apps.length === 0 && !hasData) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 pt-6 sm:pt-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Your trunk is empty
          </h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Sandook holds small apps that share files, models and search on this device. Nothing
            leaves the device unless you turn on a feature that says so.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
          <Button onClick={() => onNavigate({ view: 'settings', tab: 'backup' })}>
            Restore a backup
          </Button>
          <Button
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
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Apps</h1>

      <div
        className={`grid grid-cols-1 gap-px border border-border bg-border ${
          apps.length === 1
            ? ''
            : apps.length === 2
              ? 'sm:grid-cols-2'
              : 'sm:grid-cols-2 lg:grid-cols-3'
        }`}
      >
        {apps.map((app) => {
          const state = app.state;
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
              className="flex min-h-28 flex-col items-start justify-between gap-3 bg-card p-5 text-left transition-colors hover:bg-primary-soft/55 cursor-pointer [@media(pointer:coarse)]:min-h-28"
            >
              <div className="flex w-full flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <AppIcon app={app} size="md" />
                  <span className="text-base font-semibold text-foreground">
                    {app.manifest.name}
                  </span>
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
                  ) : null}
                </div>
                {app.manifest.description ? (
                  <p className="text-sm text-muted-foreground">{app.manifest.description}</p>
                ) : null}
                {state.status === 'failed' ? (
                  <p className="text-xs text-destructive">{state.reason}</p>
                ) : state.status === 'unsupported' ? (
                  <p className="text-xs text-warning">
                    This browser cannot isolate this plugin, so it will not run.
                  </p>
                ) : null}
              </div>
              {app.source === 'plugin' ? (
                <span className="text-xs font-medium text-muted-foreground">Plugin</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
