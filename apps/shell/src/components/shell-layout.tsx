import type { AppKey } from '@sandook/core';
import { Button, cn } from '@sandook/ui';
import { Menu, Search } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Paint } from '../personal';
import { isApplePlatform } from '../format';
import { readSidebarCollapsed, type SidebarController } from '../sidebar';
import type { ShellRoute } from '../types';
import type { Tile } from '../websites';
import { SandookMark } from './brand-mark';
import { SidebarNav } from './sidebar-nav';

const DESKTOP_SIDEBAR_ID = 'sandook-desktop-sidebar';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (target.getAttribute('role') === 'textbox') return true;
  if (
    target.closest(
      '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
    )
  ) {
    return true;
  }
  return false;
}

export function ShellLayout({
  apps,
  pinned,
  paint,
  shortcutLabel,
  route,
  attentionCount,
  sidebar,
  onNavigate,
  onOpenPalette,
  banner,
  children,
}: {
  apps: Tile[];
  pinned: readonly AppKey[];
  paint: Paint;
  shortcutLabel: string;
  route: ShellRoute;
  attentionCount: number;
  sidebar?: SidebarController | undefined;
  onNavigate: (route: ShellRoute) => void;
  onOpenPalette: () => void;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const mainRef = useRef<HTMLElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [localCollapsed, setLocalCollapsed] = useState<boolean>(() =>
    sidebar ? sidebar.isCollapsed() : readSidebarCollapsed(),
  );

  useEffect(() => {
    if (!sidebar) return;
    setLocalCollapsed(sidebar.isCollapsed());
    return sidebar.subscribe(setLocalCollapsed);
  }, [sidebar]);

  const toggleCollapsed = () => {
    if (sidebar) {
      sidebar.toggle();
    } else {
      setLocalCollapsed((prev) => !prev);
    }
  };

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

  const isMac = isApplePlatform();
  const toggleShortcutLabel = isMac ? 'Cmd+B' : 'Ctrl+B';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'b') return;
      const matchesModifier = isMac
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey;
      if (!matchesModifier) return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      event.preventDefault();
      if (sidebar) {
        sidebar.toggle();
      } else {
        setLocalCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMac, sidebar]);

  const activeApp = route.view === 'app' ? apps.find((a) => a.key === route.appKey) : undefined;

  const mobileTitle =
    route.view === 'app'
      ? (activeApp?.manifest.name ?? 'App')
      : route.view === 'settings'
        ? 'Settings'
        : route.view === 'attention'
          ? 'Needs attention'
          : 'Sandook';

  const place = `${route.view}:${route.view === 'app' ? route.appKey : route.view === 'settings' ? route.tab : ''}`;
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [place]);

  return (
    <div
      data-paint={paint}
      className="flex h-dvh w-full flex-col overflow-hidden bg-enamel text-foreground lg:flex-row"
    >
      <aside
        id={DESKTOP_SIDEBAR_ID}
        data-collapsed={localCollapsed ? 'true' : 'false'}
        className={cn(
          'hidden shrink-0 overflow-hidden transition-[width] duration-200 ease-out motion-reduce:transition-none lg:block',
          localCollapsed ? 'w-[68px]' : 'w-64',
        )}
      >
        <SidebarNav
          apps={apps}
          pinned={pinned}
          route={route}
          attentionCount={attentionCount}
          collapsed={localCollapsed}
          shortcutLabel={shortcutLabel}
          toggleShortcutLabel={toggleShortcutLabel}
          sidebarId={DESKTOP_SIDEBAR_ID}
          onNavigate={onNavigate}
          onOpenPalette={onOpenPalette}
          onToggleCollapse={toggleCollapsed}
        />
      </aside>

      {drawerOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-overlay animate-[sandook-fade-in_150ms_ease-out]"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="relative z-10 h-dvh w-72 max-w-[85vw] bg-enamel shadow-[var(--sandook-shadow-lg)]"
          >
            <SidebarNav
              apps={apps}
              pinned={pinned}
              route={route}
              attentionCount={attentionCount}
              collapsed={false}
              shortcutLabel={shortcutLabel}
              toggleShortcutLabel={toggleShortcutLabel}
              onNavigate={onNavigate}
              onOpenPalette={onOpenPalette}
              onCloseDrawer={() => setDrawerOpen(false)}
            />
          </aside>
        </div>
      ) : null}

      <header className="flex h-14 shrink-0 items-center gap-1 px-2 text-enamel-foreground lg:hidden">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Open navigation"
          className="text-enamel-foreground hover:bg-enamel-hover focus-visible:outline-primary-warm"
          onClick={() => setDrawerOpen(true)}
        >
          <Menu className="size-5!" aria-hidden="true" />
        </Button>
        <button
          type="button"
          onClick={() => onNavigate({ view: 'launcher' })}
          className="inline-flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus-visible:outline-primary-warm"
        >
          {route.view === 'launcher' ? (
            <>
              <SandookMark className="h-7 w-7" />
              <span className="font-display text-[22px] leading-none">Sandook</span>
            </>
          ) : (
            <span className="truncate text-lg font-semibold">{mobileTitle}</span>
          )}
        </button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Search and commands"
          className="text-enamel-foreground hover:bg-enamel-hover focus-visible:outline-primary-warm"
          onClick={onOpenPalette}
        >
          <Search className="size-5!" aria-hidden="true" />
        </Button>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-t-xl bg-background lg:my-2 lg:mr-2 lg:rounded-xl">
        <main
          ref={mainRef}
          className={cn(
            'min-h-0 min-w-0 flex-1 overflow-y-auto',
            route.view === 'app' ? 'flex flex-col' : 'px-4 py-7 sm:px-8 lg:px-12 lg:py-10',
          )}
        >
          {children}
        </main>
        {/* Below, so an app does not move when it appears: Chrome drops clicks in a frame that just moved. */}
        {banner}
      </div>
    </div>
  );
}
