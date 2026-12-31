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
  { label: string; Icon: typeof RefreshCw; iconClass: string; pillClass: string }
> = {
  migrating: {
    label: 'Updating',
    Icon: RefreshCw,
    iconClass: 'text-primary',
    pillClass: 'bg-primary-soft text-primary',
  },
  failed: {
    label: 'Error',
    Icon: AlertTriangle,
    iconClass: 'text-destructive',
    pillClass: 'bg-destructive-soft text-destructive',
  },
  unsupported: {
    label: 'Blocked',
    Icon: Ban,
    iconClass: 'text-warning',
    pillClass: 'bg-warning-soft text-warning',
  },
};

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
          'flex shrink-0',
          collapsed
            ? 'flex-col items-center gap-2 px-2 py-3'
            : 'h-16 items-center justify-between gap-2 px-3.5',
        )}
      >
        <Tooltip content="Sandook" enabled={collapsed}>
          <button
            type="button"
            aria-label={collapsed ? 'Sandook' : undefined}
            onClick={() => onNavigate({ view: 'launcher' })}
            className={cn(
              'group inline-flex shrink-0 items-center rounded-md text-left text-enamel-foreground transition-colors hover:bg-enamel-hover cursor-pointer focus-visible:outline-ring [@media(pointer:coarse)]:min-h-11',
              collapsed ? 'h-10 w-10 justify-center' : 'gap-2.5 py-1.5 pl-1.5 pr-2.5',
            )}
          >
            <SandookMark className="h-7 w-7 transition-transform duration-200 group-hover:-rotate-6 group-hover:scale-105" />
            {collapsed ? null : (
              <span className="flex flex-col leading-none">
                <span className="wordmark text-[20px] font-extrabold leading-none text-enamel-foreground">
                  Sandook
                </span>
                <span className="mt-0.5 text-[11px] font-semibold leading-none text-primary">
                  संदूक
                </span>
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
              className="h-9 w-9 shrink-0 rounded-sm text-enamel-muted hover:bg-enamel-hover hover:text-enamel-foreground"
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
            className="rounded-sm text-enamel-foreground hover:bg-enamel-hover lg:hidden"
            onClick={onCloseDrawer}
          >
            <X className="h-4 w-4" />
          </Button>
        ) : null}
      </div>

      <div className={cn('shrink-0', collapsed ? 'px-2 pb-2.5' : 'px-3.5 pb-3')}>
        <Tooltip content={`Search (${shortcutLabel})`} enabled={collapsed}>
          <button
            type="button"
            aria-label={collapsed ? 'Search' : undefined}
            onClick={() => {
              onCloseDrawer?.();
              onOpenPalette();
            }}
            className={cn(
              'flex h-10 items-center rounded-md border border-border bg-card text-sm text-enamel-muted shadow-[var(--sandook-shadow-xs)] transition-[border-color,color,box-shadow] hover:border-border-strong hover:text-enamel-foreground hover:shadow-[var(--sandook-shadow-sm)] cursor-pointer focus-visible:outline-ring [@media(pointer:coarse)]:min-h-11',
              collapsed ? 'mx-auto w-10 justify-center' : 'w-full justify-between gap-2 px-3',
            )}
          >
            {collapsed ? (
              <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <>
                <span className="inline-flex items-center gap-2 truncate font-medium">
                  <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Search</span>
                </span>
                <kbd className="hidden rounded-[6px] border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-enamel-muted sm:inline">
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
          'flex min-h-0 flex-1 flex-col overflow-y-auto py-1',
          collapsed ? 'items-center px-2' : 'px-3',
        )}
      >
        {!collapsed && apps.length > 0 ? (
          <div className="px-2 pb-1.5 pt-1 text-[11px] font-bold uppercase tracking-wider text-enamel-muted/80">
            Apps
          </div>
        ) : null}

        {apps.length > 0 ? (
          <ul className={cn('flex flex-col gap-1', collapsed ? 'items-center' : 'w-full')}>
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
                        'group relative flex items-center rounded-md text-left text-sm transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-ring [@media(pointer:coarse)]:min-h-11',
                        collapsed ? 'h-10 w-10 justify-center' : 'w-full gap-2.5 px-2.5 py-2',
                        isActive
                          ? 'bg-enamel-active font-bold text-enamel-foreground shadow-[var(--sandook-shadow-sm)] ring-1 ring-border/70'
                          : 'font-medium text-enamel-foreground/85 hover:bg-enamel-hover hover:text-enamel-foreground',
                      )}
                    >
                      <AppIcon
                        app={app}
                        size="sm"
                        className="transition-transform duration-150 group-hover:scale-105"
                      />
                      {collapsed ? (
                        status ? (
                          <span
                            aria-hidden="true"
                            className={cn(
                              'absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-card shadow-xs ring-1 ring-border',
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
                            <span
                              className={cn(
                                'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none',
                                status.pillClass,
                              )}
                            >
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
            No apps installed yet.
          </p>
        )}
      </nav>

      <div
        className={cn(
          'flex shrink-0 flex-col gap-1 border-t border-enamel-seam p-2.5',
          collapsed && 'items-center px-2',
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
                'relative flex items-center rounded-md text-left text-sm transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-ring [@media(pointer:coarse)]:min-h-11',
                collapsed ? 'h-10 w-10 justify-center' : 'w-full justify-between gap-2 px-2.5 py-2',
                route.view === 'attention'
                  ? 'bg-enamel-active font-bold text-enamel-foreground shadow-[var(--sandook-shadow-sm)] ring-1 ring-border/70'
                  : 'font-medium text-enamel-foreground hover:bg-enamel-hover',
              )}
            >
              {collapsed ? (
                <>
                  <AlertCircle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                  <span
                    aria-hidden="true"
                    className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-center font-mono text-[10px] font-bold leading-4 text-primary-foreground tabular-nums"
                  >
                    {attentionBadge}
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <AlertCircle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                    <span className="truncate">Needs attention</span>
                  </span>
                  <span className="rounded-full bg-warning-soft px-2 py-0.5 font-mono text-[11px] font-bold text-warning tabular-nums">
                    {attentionCount}
                  </span>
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
              'flex items-center rounded-md text-left text-sm transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-ring [@media(pointer:coarse)]:min-h-11',
              collapsed ? 'h-10 w-10 justify-center' : 'w-full gap-2.5 px-2.5 py-2',
              route.view === 'settings'
                ? 'bg-enamel-active font-bold text-enamel-foreground shadow-[var(--sandook-shadow-sm)] ring-1 ring-border/70'
                : 'font-medium text-enamel-foreground/85 hover:bg-enamel-hover hover:text-enamel-foreground',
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
