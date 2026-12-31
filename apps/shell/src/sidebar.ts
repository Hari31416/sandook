import type { Stop } from '@sandook/sdk';

const SIDEBAR_STORAGE_KEY = 'sandook.sidebar';

export interface SidebarController {
  isCollapsed(): boolean;
  setCollapsed(collapsed: boolean): void;
  toggle(): void;
  subscribe(fn: (collapsed: boolean) => void): Stop;
  dispose(): void;
}

export function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'collapsed';
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
  return false;
}

function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
}

export function createSidebarController(initial?: boolean): SidebarController {
  let collapsed = initial ?? readSidebarCollapsed();
  const listeners = new Set<(next: boolean) => void>();

  const setCollapsed = (next: boolean) => {
    if (next === collapsed) return;
    collapsed = next;
    writeSidebarCollapsed(collapsed);
    listeners.forEach((fn) => fn(collapsed));
  };

  return {
    isCollapsed: () => collapsed,
    setCollapsed,
    toggle() {
      setCollapsed(!collapsed);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    dispose() {
      listeners.clear();
    },
  };
}
