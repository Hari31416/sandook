import type { AppInfo, Core } from '@sandook/core';
import { SdkError, type Stop } from '@sandook/sdk';
import { Button } from '@sandook/ui';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../format';

export function AppHost({
  core,
  app,
  onBack,
}: {
  core: Core;
  app: AppInfo | undefined;
  onBack: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [mountStatus, setMountStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [showSlowLoading, setShowSlowLoading] = useState(false);
  const [mountError, setMountError] = useState<string | undefined>(undefined);
  const [unsupported, setUnsupported] = useState(false);

  const appKey = app?.key;
  const appStateStatus = app?.state.status;
  const appSource = app?.source;
  const hasUi = Boolean(app?.manifest.entry.ui);

  useEffect(() => {
    setMountError(undefined);
    setUnsupported(false);
    setShowSlowLoading(false);

    if (!appKey || appStateStatus !== 'ready' || !hasUi) {
      setMountStatus('idle');
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let cleanup: Stop | undefined;

    setMountStatus('loading');
    const slowTimer = window.setTimeout(() => {
      if (!cancelled) setShowSlowLoading(true);
    }, 180);

    const mount = async () => {
      try {
        if (appSource === 'plugin') {
          const stop = await core.apps.mountPlugin(appKey, container);
          if (cancelled) {
            stop();
            return;
          }
          cleanup = stop;
        } else {
          const [ui, sdk] = await Promise.all([core.apps.loadUi(appKey), core.apps.sdk(appKey)]);
          if (cancelled) return;
          const maybeStop = ui.mount(container, sdk);
          if (typeof maybeStop === 'function') cleanup = maybeStop;
        }
        window.clearTimeout(slowTimer);
        if (!cancelled) {
          setShowSlowLoading(false);
          setMountStatus('ready');
        }
      } catch (err) {
        window.clearTimeout(slowTimer);
        if (cancelled) return;
        setShowSlowLoading(false);
        if (err instanceof SdkError && err.code === 'unsupported') {
          setUnsupported(true);
        }
        setMountError(
          err instanceof SdkError && err.code === 'unsupported'
            ? 'This browser cannot isolate plugins, so this plugin cannot run here.'
            : errorMessage(err, 'Could not load this app.'),
        );
        setMountStatus('error');
      }
    };

    void mount();

    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      try {
        cleanup?.();
      } catch {
        // Ignore cleanup errors from an app leaving the screen.
      }
      container.replaceChildren();
    };
  }, [core, appKey, appStateStatus, appSource, hasUi, attempt]);

  if (!app) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-10 sm:px-8">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">App not found</h1>
        <p className="text-sm text-muted-foreground">This app is not installed on this device.</p>
        <div>
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to apps
          </Button>
        </div>
      </div>
    );
  }

  if (app.state.status === 'migrating') {
    return (
      <div
        className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 py-10 sm:px-8"
        aria-live="polite"
      >
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
          {app.manifest.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          Updating stored records for this app. It will open when the migration finishes.
        </p>
      </div>
    );
  }

  if (app.state.status === 'failed') {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-10 sm:px-8">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
          {app.manifest.name}
        </h1>
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive-soft p-4 text-sm text-destructive"
        >
          {app.state.reason}
        </div>
        <div>
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to apps
          </Button>
        </div>
      </div>
    );
  }

  if (app.state.status === 'unsupported' || unsupported) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-10 sm:px-8">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
          {app.manifest.name}
        </h1>
        <div
          role="alert"
          className="rounded-md border border-warning/40 bg-warning-soft p-4 text-sm text-warning"
        >
          This browser lacks the isolation headers Sandook requires for external plugins, so this
          plugin will not run here. Use Chrome or Edge 152 or newer.
        </div>
        <div>
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to apps
          </Button>
        </div>
      </div>
    );
  }

  if (!hasUi) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-10 sm:px-8">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
          {app.manifest.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          This app runs actions in the background and does not have a screen of its own.
        </p>
        <div>
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to apps
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {mountStatus === 'loading' && showSlowLoading ? (
        <div aria-live="polite" className="px-4 py-6 text-sm text-muted-foreground sm:px-8">
          Loading {app.manifest.name}...
        </div>
      ) : null}

      {mountStatus === 'error' && mountError ? (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-10 sm:px-8">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
            {app.manifest.name}
          </h1>
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-md border border-destructive/40 bg-destructive-soft p-4 text-sm text-destructive"
          >
            <p>{mountError}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </Button>
              <Button variant="ghost" size="sm" onClick={onBack}>
                Back to apps
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div
        ref={containerRef}
        data-app-host={app.key}
        className={mountStatus === 'error' ? 'hidden' : 'min-h-0 flex-1'}
      />
    </div>
  );
}
