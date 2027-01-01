import type { AppInfo, AppKey } from '@sandook/core';
import { Button, cn, Tooltip } from '@sandook/ui';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  ExternalLink,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { shelve } from '../shelves';
import type { ShellRoute } from '../types';
import { NEW_TAB, type Tile } from '../websites';
import { AppIcon, SandookMark } from './brand-mark';

const ITEM =
  'group relative flex shrink-0 cursor-pointer items-center rounded-md text-left transition-colors focus-visible:outline-primary-warm [@media(pointer:coarse)]:min-h-11';
const itemState = (active: boolean) =>
  active
    ? 'bg-background font-semibold text-foreground'
    : 'text-enamel-foreground hover:bg-enamel-hover';
const itemShape = (collapsed: boolean) =>
  collapsed ? 'h-10 w-10 justify-center' : 'w-full gap-3 px-2.5 py-1.5';

const APP_STATUS: Record<
  Exclude<AppInfo['state']['status'], 'ready'>,
  { label: string; Icon: typeof RefreshCw }
> = {
  migrating: { label: 'Updating', Icon: RefreshCw },
  failed: { label: 'Error', Icon: AlertTriangle },
  unsupported: { label: 'Blocked', Icon: Ban },
};

export function SidebarNav({
  apps,
  pinned,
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
  apps: Tile[];
  pinned: readonly AppKey[];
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

  const shelves = shelve(apps, pinned, 0);

  return (
    <div className="flex h-full flex-col text-enamel-foreground">
      <div
        className={cn(
          'flex shrink-0',
          collapsed
            ? 'flex-col items-center gap-2 px-2 pb-3 pt-4'
            : 'items-center justify-between gap-2 px-3 pb-3 pt-4',
        )}
      >
        <Tooltip content="Sandook" enabled={collapsed}>
          <button
            type="button"
            aria-label={collapsed ? 'Sandook' : undefined}
            aria-current={route.view === 'launcher' ? 'page' : undefined}
            onClick={() => onNavigate({ view: 'launcher' })}
            className={cn(
              'inline-flex shrink-0 cursor-pointer items-center rounded-md text-left transition-colors hover:bg-enamel-hover focus-visible:outline-primary-warm [@media(pointer:coarse)]:min-h-11',
              collapsed ? 'h-10 w-10 justify-center' : 'gap-2.5 px-2 py-1',
            )}
          >
            <SandookMark className="h-8 w-8" />
            {collapsed ? null : (
              <span className="font-display text-[26px] leading-none">Sandook</span>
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
              className="shrink-0 text-enamel-muted hover:bg-enamel-hover hover:text-enamel-foreground focus-visible:outline-primary-warm"
              onClick={onToggleCollapse}
            >
              {collapsed ? (
                <PanelLeftOpen aria-hidden="true" />
              ) : (
                <PanelLeftClose aria-hidden="true" />
              )}
            </Button>
          </Tooltip>
        ) : null}

        {onCloseDrawer ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close navigation"
            className="text-enamel-foreground hover:bg-enamel-hover focus-visible:outline-primary-warm lg:hidden"
            onClick={onCloseDrawer}
          >
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      <div aria-hidden="true" className="trunk-border shrink-0" />

      <div className={cn('shrink-0 pb-3 pt-3', collapsed ? 'px-2' : 'px-3')}>
        <Tooltip content={`Search (${shortcutLabel})`} enabled={collapsed}>
          <button
            type="button"
            aria-label={collapsed ? 'Search' : undefined}
            onClick={() => {
              onCloseDrawer?.();
              onOpenPalette();
            }}
            className={cn(
              ITEM,
              itemShape(collapsed),
              itemState(false),
              'border border-enamel-muted/60 hover:border-enamel-muted',
              collapsed && 'mx-auto',
            )}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
              <Search className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            {collapsed ? null : (
              <>
                <span className="flex-1">Search</span>
                <kbd className="font-sans text-sm text-enamel-muted">{shortcutLabel}</kbd>
              </>
            )}
          </button>
        </Tooltip>
      </div>

      <nav
        aria-label="Primary"
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto pb-3 [scrollbar-color:var(--sandook-enamel-seam)_transparent] [scrollbar-width:thin]',
          collapsed ? 'items-center gap-1 px-2' : 'gap-4 px-3',
        )}
      >
        {shelves.map((shelf) => (
          <div key={shelf.id} className={collapsed ? undefined : 'w-full'}>
            {shelf.label && !collapsed ? (
              <p className="px-2.5 pb-1 text-sm text-enamel-muted">{shelf.label}</p>
            ) : null}
            <ul
              aria-label={shelf.label ?? 'Apps'}
              className={cn('flex flex-col gap-0.5', collapsed && 'items-center gap-1')}
            >
              {shelf.apps.map((app) => {
                const { name } = app.manifest;
                const isActive = route.view === 'app' && route.appKey === app.key;
                const status =
                  app.state.status === 'ready' ? undefined : APP_STATUS[app.state.status];

                return (
                  <li key={app.key} className={collapsed ? undefined : 'w-full'}>
                    <Tooltip
                      content={status ? `${name}: ${status.label}` : name}
                      enabled={collapsed}
                    >
                      {app.url ? (
                        <a
                          href={app.url}
                          {...NEW_TAB}
                          aria-label={`${name} (opens in a new tab)`}
                          className={cn(ITEM, itemShape(collapsed), itemState(false))}
                        >
                          <AppIcon key={app.iconUrl} app={app} size="sm" />
                          {collapsed ? null : (
                            <>
                              <span className="min-w-0 flex-1 truncate">{name}</span>
                              <ExternalLink
                                className="h-3.5 w-3.5 shrink-0 text-enamel-muted"
                                aria-hidden="true"
                              />
                            </>
                          )}
                        </a>
                      ) : (
                        <button
                          type="button"
                          aria-label={
                            collapsed ? (status ? `${name}, ${status.label}` : name) : undefined
                          }
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => onNavigate({ view: 'app', appKey: app.key, path: '/' })}
                          className={cn(ITEM, itemShape(collapsed), itemState(isActive))}
                        >
                          <AppIcon app={app} size="sm" />
                          {collapsed ? null : (
                            <span className="min-w-0 flex-1 truncate">{name}</span>
                          )}
                          {status && collapsed ? (
                            <span
                              aria-hidden="true"
                              className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary-warm text-[#3a1030]"
                            >
                              <status.Icon className="h-2.5 w-2.5" />
                            </span>
                          ) : null}
                          {status && !collapsed ? (
                            <span
                              className={cn(
                                'inline-flex shrink-0 items-center gap-1 text-sm font-normal',
                                !isActive && 'text-primary-warm',
                              )}
                            >
                              <status.Icon className="h-3.5 w-3.5" aria-hidden="true" />
                              {status.label}
                            </span>
                          ) : null}
                        </button>
                      )}
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {apps.length === 0 ? (
          <p className={cn('px-2.5 text-enamel-muted', collapsed && 'sr-only')}>
            No apps installed yet.
          </p>
        ) : null}
      </nav>

      <div
        className={cn(
          'flex shrink-0 flex-col gap-0.5 border-t border-enamel-seam py-3',
          collapsed ? 'items-center px-2' : 'px-3',
        )}
      >
        {attentionCount > 0 ? (
          <Tooltip content={`Needs attention (${attentionCount})`} enabled={collapsed}>
            <button
              type="button"
              aria-label={collapsed ? attentionAriaLabel : undefined}
              aria-current={route.view === 'attention' ? 'page' : undefined}
              onClick={() => onNavigate({ view: 'attention' })}
              className={cn(ITEM, itemShape(collapsed), itemState(route.view === 'attention'))}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                <AlertCircle className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              {collapsed ? null : <span className="flex-1 truncate">Needs attention</span>}
              <span
                aria-hidden={collapsed || undefined}
                className={cn(
                  'min-w-5 rounded-full bg-primary-warm px-1.5 text-center text-xs font-bold leading-5 text-[#3a1030] tabular-nums',
                  collapsed && 'absolute -right-1 -top-1 min-w-4 px-1 text-[10px] leading-4',
                )}
              >
                {attentionBadge}
              </span>
            </button>
          </Tooltip>
        ) : null}

        <Tooltip content="Settings" enabled={collapsed}>
          <button
            type="button"
            aria-label={collapsed ? 'Settings' : undefined}
            aria-current={route.view === 'settings' ? 'page' : undefined}
            onClick={() => onNavigate({ view: 'settings', tab: 'appearance' })}
            className={cn(ITEM, itemShape(collapsed), itemState(route.view === 'settings'))}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
              <Settings className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            {collapsed ? null : <span>Settings</span>}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
