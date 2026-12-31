import type { AppInfo } from '@sandook/core';
import { Button, cn, Tooltip } from '@sandook/ui';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import type { ShellRoute } from '../types';
import { AppIcon, SandookMark } from './brand-mark';

const APP_STATUS: Record<
  Exclude<AppInfo['state']['status'], 'ready'>,
  { label: string; Icon: typeof RefreshCw; iconClass: string }
> = {
  migrating: {
    label: 'Updating',
    Icon: RefreshCw,
    iconClass: 'text-enamel-foreground',
  },
  failed: {
    label: 'Error',
    Icon: AlertTriangle,
    iconClass: 'text-[#f7a8a8]',
  },
  unsupported: {
    label: 'Blocked',
    Icon: Ban,
    iconClass: 'text-[#f5d08a]',
  },
};

function appInitial(name: string): string {
  const trimmed = name.trim();
  const [first] = Array.from(trimmed);
  return first ? first.toUpperCase() : '?';
}

export function SidebarNav({
  apps,
  route,
  attentionCount,
  collapsed,
  shortcutLabel,
  toggleShortcutLabel,
  sidebarId,
  onNavigate,
  onOpenPalette,
  onToggleCollapse,
  onCloseDrawer,
}: {
  apps: AppInfo[];
  route: ShellRoute;
  attentionCount: number;
  collapsed: boolean;
  shortcutLabel: string;
  toggleShortcutLabel: string;
  sidebarId?: string;
  onNavigate: (route: ShellRoute) => void;
  onOpenPalette: () => void;
  onToggleCollapse?: () => void;
  onCloseDrawer?: () => void;
}) {
  const attentionBadge = attentionCount > 99 ? '99+' : String(attentionCount);
  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  const attentionAriaLabel =
    attentionCount > 0 ? `Needs attention, ${attentionCount}` : 'Needs attention';

  return (
    <div className="flex h-full flex-col bg-enamel text-enamel-foreground">
      <div
        className={cn(
          'flex shrink-0 border-b border-enamel-seam',
          collapsed
            ? 'flex-col items-center gap-1.5 px-1.5 py-2.5'
            : 'h-14 items-center justify-between gap-2 px-3',
        )}
      >
        <Tooltip content="Sandook" enabled={collapsed}>
          <button
            type="button"
            aria-label={collapsed ? 'Sandook' : undefined}
            onClick={() => onNavigate({ view: 'launcher' })}
            className={cn(
              'inline-flex shrink-0 items-center rounded-sm text-left text-enamel-foreground transition-opacity hover:opacity-85 cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11',
              collapsed ? 'h-9 w-9 justify-center' : 'gap-2.5 py-1 pl-1 pr-2',
            )}
          >
            <SandookMark />
            {collapsed ? null : (
              <span className="flex items-baseline gap-2">
                <span className="wordmark text-[20px] font-semibold leading-none">Sandook</span>
                <span className="text-xs font-medium leading-none text-enamel-muted">संदूक</span>
              </span>
            )}
          </button>
        </Tooltip>

        {onToggleCollapse ? (
          <Tooltip content={`${toggleLabel} (${toggleShortcutLabel})`} enabled={collapsed}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={toggleLabel}
              aria-expanded={!collapsed}
              aria-controls={sidebarId}
              title={!collapsed ? `${toggleLabel} (${toggleShortcutLabel})` : undefined}
              className="h-9 w-9 shrink-0 text-enamel-muted hover:bg-enamel-hover hover:text-enamel-foreground focus-visible:outline-enamel-foreground"
              onClick={onToggleCollapse}
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </Tooltip>
        ) : null}

        {onCloseDrawer ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close navigation"
            className="text-enamel-foreground hover:bg-enamel-hover lg:hidden"
            onClick={onCloseDrawer}
          >
            <X className="h-4 w-4" />
          </Button>
        ) : null}
      </div>

      <div className={cn('shrink-0 border-b border-enamel-seam', collapsed ? 'p-2' : 'p-3')}>
        <Tooltip content={`Search (${shortcutLabel})`} enabled={collapsed}>
          <button
            type="button"
            aria-label={collapsed ? 'Search' : undefined}
            onClick={() => {
              onCloseDrawer?.();
              onOpenPalette();
            }}
            className={cn(
              'flex h-9 items-center rounded-sm border border-enamel-muted/35 bg-enamel-seam/55 text-sm text-enamel-muted transition-colors hover:border-enamel-muted/60 hover:text-enamel-foreground cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11',
              collapsed ? 'mx-auto w-9 justify-center' : 'w-full justify-between gap-2 px-2.5',
            )}
          >
            {collapsed ? (
              <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <>
                <span className="inline-flex items-center gap-2 truncate">
                  <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Search</span>
                </span>
                <kbd className="hidden rounded-sm border border-enamel-muted/35 px-1.5 py-0.5 font-mono text-[10px] font-medium text-enamel-muted sm:inline">
                  {shortcutLabel}
                </kbd>
              </>
            )}
          </button>
        </Tooltip>
      </div>

      <nav
        aria-label="Primary"
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto py-2.5',
          collapsed ? 'items-center px-1.5' : 'px-2',
        )}
      >
        {apps.length > 0 ? (
          <ul className={cn('flex flex-col gap-0.5', collapsed ? 'items-center' : 'w-full')}>
            {apps.map((app) => {
              const isActive = route.view === 'app' && route.appKey === app.key;
              const status =
                app.state.status === 'ready' ? undefined : APP_STATUS[app.state.status];
              const tooltipText = status
                ? `${app.manifest.name}: ${status.label}`
                : app.manifest.name;
              const ariaLabel = collapsed
                ? status
                  ? `${app.manifest.name}, ${status.label}`
                  : app.manifest.name
                : undefined;

              return (
                <li key={app.key} className={collapsed ? undefined : 'w-full'}>
                  <Tooltip content={tooltipText} enabled={collapsed}>
                    <button
                      type="button"
                      aria-label={ariaLabel}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => onNavigate({ view: 'app', appKey: app.key, path: '/' })}
                      className={cn(
                        'relative flex items-center rounded-sm text-left text-sm transition-colors cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11',
                        collapsed ? 'h-9 w-9 justify-center' : 'w-full gap-2.5 px-2.5 py-2',
                        isActive
                          ? 'bg-enamel-active font-semibold text-enamel-foreground'
                          : 'text-enamel-foreground/90 hover:bg-enamel-hover',
                      )}
                    >
                      <AppIcon
                        app={app}
                        size="sm"
                        className="border-enamel-muted/30"
                        fallback={
                          collapsed ? (
                            <span
                              aria-hidden="true"
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border border-enamel-muted/35 text-[11px] font-semibold uppercase leading-none text-enamel-foreground"
                            >
                              {appInitial(app.manifest.name)}
                            </span>
                          ) : null
                        }
                      />
                      {collapsed ? (
                        status ? (
                          <span
                            aria-hidden="true"
                            className={cn(
                              'absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-enamel-seam ring-1 ring-enamel',
                              status.iconClass,
                            )}
                          >
                            <status.Icon className="h-2.5 w-2.5" />
                          </span>
                        ) : null
                      ) : (
                        <>
                          <span className="min-w-0 flex-1 truncate">{app.manifest.name}</span>
                          {status ? (
                            <span className="shrink-0 text-xs text-enamel-muted">
                              {status.label}
                            </span>
                          ) : null}
                        </>
                      )}
                    </button>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={cn('px-2.5 py-2 text-sm text-enamel-muted', collapsed && 'sr-only')}>
            No apps installed.
          </p>
        )}
      </nav>

      <div
        className={cn(
          'flex shrink-0 flex-col gap-0.5 border-t border-enamel-seam p-2',
          collapsed && 'items-center',
        )}
      >
        {attentionCount > 0 ? (
          <Tooltip content={`Needs attention (${attentionCount})`} enabled={collapsed}>
            <button
              type="button"
              aria-label={collapsed ? attentionAriaLabel : undefined}
              aria-current={route.view === 'attention' ? 'page' : undefined}
              onClick={() => onNavigate({ view: 'attention' })}
              className={cn(
                'relative flex items-center rounded-sm text-left text-sm transition-colors cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11',
                collapsed ? 'h-9 w-9 justify-center' : 'w-full justify-between gap-2 px-2.5 py-2',
                route.view === 'attention'
                  ? 'bg-enamel-active font-semibold text-enamel-foreground'
                  : 'text-enamel-foreground hover:bg-enamel-hover',
              )}
            >
              {collapsed ? (
                <>
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span
                    aria-hidden="true"
                    className="absolute -right-1 -top-1 min-w-4 rounded-sm bg-enamel-foreground px-1 text-center font-mono text-[10px] font-semibold leading-4 text-enamel tabular-nums"
                  >
                    {attentionBadge}
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">Needs attention</span>
                  </span>
                  <span className="font-mono text-xs tabular-nums">{attentionCount}</span>
                </>
              )}
            </button>
          </Tooltip>
        ) : null}

        <Tooltip content="Settings" enabled={collapsed}>
          <button
            type="button"
            aria-label={collapsed ? 'Settings' : undefined}
            aria-current={route.view === 'settings' ? 'page' : undefined}
            onClick={() => onNavigate({ view: 'settings', tab: 'appearance' })}
            className={cn(
              'flex items-center rounded-sm text-left text-sm transition-colors cursor-pointer focus-visible:outline-enamel-foreground [@media(pointer:coarse)]:min-h-11',
              collapsed ? 'h-9 w-9 justify-center' : 'w-full gap-2.5 px-2.5 py-2',
              route.view === 'settings'
                ? 'bg-enamel-active font-semibold text-enamel-foreground'
                : 'text-enamel-foreground/90 hover:bg-enamel-hover',
            )}
          >
            <Settings className="h-4 w-4 shrink-0 text-enamel-muted" aria-hidden="true" />
            {collapsed ? null : <span>Settings</span>}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
