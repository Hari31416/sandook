import type { AppInfo } from '@sandook/core';
import { Button, cn } from '@sandook/ui';
import { AlertCircle, Menu, Search, Settings, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { ShellRoute } from '../types';
import { AppIcon, SandookMark } from './brand-mark';

export function ShellLayout({
  apps,
  route,
  attentionCount,
  onNavigate,
  onOpenPalette,
  banner,
  children,
}: {
  apps: AppInfo[];
  route: ShellRoute;
  attentionCount: number;
  onNavigate: (route: ShellRoute) => void;
  onOpenPalette: () => void;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
  }, [route]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const activeApp = route.view === 'app' ? apps.find((a) => a.key === route.appKey) : undefined;

  const isMac =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
  const shortcutLabel = isMac ? 'Cmd K' : 'Ctrl K';

  const navContent = (
    <div className="flex h-full flex-col bg-enamel text-enamel-foreground">
      <div className="flex h-14 items-center justify-between border-b border-enamel-seam px-4">
        <button
          type="button"
          onClick={() => onNavigate({ view: 'launcher' })}
          className="inline-flex items-center gap-2.5 rounded-sm py-1 pr-2 text-left text-enamel-foreground transition-opacity hover:opacity-85 cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11"
        >
          <SandookMark />
          <span className="flex items-baseline gap-2">
            <span className="wordmark text-[20px] font-semibold leading-none">Sandook</span>
            <span className="text-xs font-medium leading-none text-enamel-muted">संदूक</span>
          </span>
        </button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close navigation"
          className="text-enamel-foreground hover:bg-enamel-hover lg:hidden"
          onClick={() => setDrawerOpen(false)}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="border-b border-enamel-seam p-3">
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            onOpenPalette();
          }}
          className="flex h-9 w-full items-center justify-between gap-2 rounded-sm border border-enamel-muted/35 bg-enamel-seam/55 px-2.5 text-sm text-enamel-muted transition-colors hover:border-enamel-muted/60 hover:text-enamel-foreground cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11"
        >
          <span className="inline-flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Search</span>
          </span>
          <kbd className="hidden rounded-sm border border-enamel-muted/35 px-1.5 py-0.5 font-mono text-[10px] font-medium text-enamel-muted sm:inline">
            {shortcutLabel}
          </kbd>
        </button>
      </div>

      <nav
        aria-label="Primary"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-2.5"
      >
        {apps.length > 0 ? (
          <ul className="flex flex-col gap-0.5">
            {apps.map((app) => {
              const isActive = route.view === 'app' && route.appKey === app.key;
              return (
                <li key={app.key}>
                  <button
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onNavigate({ view: 'app', appKey: app.key, path: '/' })}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-sm transition-colors cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11',
                      isActive
                        ? 'bg-enamel-active font-semibold text-enamel-foreground'
                        : 'text-enamel-foreground/90 hover:bg-enamel-hover',
                    )}
                  >
                    <AppIcon app={app} size="sm" className="border-enamel-muted/30" />
                    <span className="min-w-0 flex-1 truncate">{app.manifest.name}</span>
                    {app.state.status !== 'ready' ? (
                      <span className="shrink-0 text-xs text-enamel-muted">
                        {app.state.status === 'migrating'
                          ? 'Updating'
                          : app.state.status === 'failed'
                            ? 'Error'
                            : 'Blocked'}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-2.5 py-2 text-sm text-enamel-muted">No apps installed.</p>
        )}
      </nav>

      <div className="flex flex-col gap-0.5 border-t border-enamel-seam p-2">
        {attentionCount > 0 ? (
          <button
            type="button"
            aria-current={route.view === 'attention' ? 'page' : undefined}
            onClick={() => onNavigate({ view: 'attention' })}
            className={cn(
              'flex w-full items-center justify-between gap-2 rounded-sm px-2.5 py-2 text-left text-sm transition-colors cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11',
              route.view === 'attention'
                ? 'bg-enamel-active font-semibold text-enamel-foreground'
                : 'text-enamel-foreground hover:bg-enamel-hover',
            )}
          >
            <span className="inline-flex items-center gap-2.5 truncate">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Needs attention</span>
            </span>
            <span className="font-mono text-xs tabular-nums">{attentionCount}</span>
          </button>
        ) : null}

        <button
          type="button"
          aria-current={route.view === 'settings' ? 'page' : undefined}
          onClick={() => onNavigate({ view: 'settings', tab: 'appearance' })}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-sm transition-colors cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11',
            route.view === 'settings'
              ? 'bg-enamel-active font-semibold text-enamel-foreground'
              : 'text-enamel-foreground/90 hover:bg-enamel-hover',
          )}
        >
          <Settings className="h-4 w-4 shrink-0 text-enamel-muted" aria-hidden="true" />
          <span>Settings</span>
        </button>
      </div>
    </div>
  );

  const mobileTitle =
    route.view === 'app'
      ? (activeApp?.manifest.name ?? 'App')
      : route.view === 'settings'
        ? 'Settings'
        : route.view === 'attention'
          ? 'Needs attention'
          : 'Sandook';

  return (
    <div className="flex min-h-dvh w-full bg-background text-foreground">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-enamel-seam bg-enamel lg:block">
        {navContent}
      </aside>

      {drawerOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-overlay"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="relative z-10 h-dvh w-72 max-w-[85vw] border-r border-enamel-seam bg-enamel"
          >
            {navContent}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-enamel-seam bg-enamel px-3 text-enamel-foreground lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open navigation"
              className="text-enamel-foreground hover:bg-enamel-hover"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <button
              type="button"
              onClick={() => onNavigate({ view: 'launcher' })}
              className="inline-flex min-w-0 items-center gap-2 text-left text-enamel-foreground cursor-pointer focus-visible:outline-enamel-foreground"
            >
              {route.view === 'launcher' ? (
                <>
                  <SandookMark className="h-4 w-4" />
                  <span className="wordmark truncate text-lg font-semibold leading-none">
                    Sandook
                  </span>
                  <span className="text-xs leading-none text-enamel-muted">संदूक</span>
                </>
              ) : (
                <span className="truncate text-base font-semibold">{mobileTitle}</span>
              )}
            </button>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Search and commands"
            className="text-enamel-foreground hover:bg-enamel-hover"
            onClick={onOpenPalette}
          >
            <Search className="h-4 w-4" />
          </Button>
        </header>

        {banner}

        <main
          className={cn(
            'min-w-0 flex-1',
            route.view === 'app' ? 'flex flex-col' : 'px-4 py-6 sm:px-8 sm:py-8 lg:px-12 lg:py-10',
          )}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
