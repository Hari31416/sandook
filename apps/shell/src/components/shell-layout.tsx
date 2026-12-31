import type { AppInfo } from '@sandook/core';
import { Button, cn } from '@sandook/ui';
import { Menu, Search } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { readSidebarCollapsed, type SidebarController } from '../sidebar';
import type { ShellRoute } from '../types';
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
  route,
  attentionCount,
  sidebar,
  onNavigate,
  onOpenPalette,
  banner,
  children,
}: {
  apps: AppInfo[];
  route: ShellRoute;
  attentionCount: number;
  sidebar?: SidebarController | undefined;
  onNavigate: (route: ShellRoute) => void;
  onOpenPalette: () => void;
  banner?: ReactNode;
  children: ReactNode;
}) {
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

  const isMac =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
  const shortcutLabel = isMac ? 'Cmd K' : 'Ctrl K';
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

  return (
    <div className="flex min-h-dvh w-full bg-background text-foreground">
      <aside
        id={DESKTOP_SIDEBAR_ID}
        data-collapsed={localCollapsed ? 'true' : 'false'}
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 overflow-hidden border-r border-enamel-seam bg-enamel transition-[width] duration-200 ease-out motion-reduce:transition-none lg:block',
          localCollapsed ? 'w-[68px]' : 'w-64',
        )}
      >
        <SidebarNav
          apps={apps}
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
            className="fixed inset-0 bg-overlay backdrop-blur-[2px] animate-[sandook-fade-in_150ms_ease-out]"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="relative z-10 h-dvh w-72 max-w-[85vw] border-r border-enamel-seam bg-enamel shadow-[var(--sandook-shadow-lg)]"
          >
            <SidebarNav
              apps={apps}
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

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-enamel-seam bg-enamel/95 px-3 text-enamel-foreground backdrop-blur-sm lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open navigation"
              className="rounded-sm text-enamel-foreground hover:bg-enamel-hover"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <button
              type="button"
              onClick={() => onNavigate({ view: 'launcher' })}
              className="inline-flex min-w-0 items-center gap-2 text-left text-enamel-foreground cursor-pointer focus-visible:outline-ring"
            >
              {route.view === 'launcher' ? (
                <>
                  <SandookMark className="h-6 w-6" />
                  <span className="wordmark truncate text-lg font-extrabold leading-none">
                    Sandook
                  </span>
                  <span className="text-xs font-medium leading-none text-primary">संदूक</span>
                </>
              ) : (
                <span className="truncate text-base font-bold">{mobileTitle}</span>
              )}
            </button>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Search and commands"
            className="rounded-sm text-enamel-foreground hover:bg-enamel-hover"
            onClick={onOpenPalette}
          >
            <Search className="h-4 w-4" />
          </Button>
        </header>

        {banner}

        <main
          className={cn(
            'min-w-0 flex-1',
            route.view === 'app'
              ? 'flex flex-col bg-background'
              : 'sandook-canvas px-4 py-7 sm:px-8 sm:py-10 lg:px-14 lg:py-12',
          )}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
