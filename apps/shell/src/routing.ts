import type { AppKey } from '@sandook/core';
import type { Stop } from '@sandook/sdk';
import type { SettingsTab, ShellRoute } from './types';

const INTERNAL_KEY_RE = /^[a-z][a-z0-9-]{1,39}$/;
export const SETTINGS_TABS: readonly SettingsTab[] = [
  'appearance',
  'sync',
  'storage',
  'models',
  'backup',
  'websites',
  'plugins',
];

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array | undefined {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLength));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return undefined;
  }
}

/** Encodes an app key into a URL-safe single path segment. */
export function encodeAppKey(appKey: AppKey): string {
  if (INTERNAL_KEY_RE.test(appKey) && !appKey.startsWith('u-')) {
    return appKey;
  }
  const encoded = bytesToBase64Url(new TextEncoder().encode(appKey));
  return `u-${encoded}`;
}

export function decodeAppKey(segment: string): AppKey | undefined {
  if (!segment) return undefined;
  if (segment.startsWith('u-')) {
    const bytes = base64UrlToBytes(segment.slice(2));
    if (!bytes) return undefined;
    try {
      return new TextDecoder().decode(bytes);
    } catch {
      return undefined;
    }
  }
  if (INTERNAL_KEY_RE.test(segment)) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

export function normalizeAppPath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return '/';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function parseLocation(pathname: string, search = '', hash = ''): ShellRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return { view: 'launcher' };
  if (clean === '/attention') return { view: 'attention' };
  if (clean === '/settings') return { view: 'settings', tab: 'appearance' };
  if (clean.startsWith('/settings/')) {
    const rawTab = clean.slice('/settings/'.length).split('/')[0] ?? '';
    const tab = SETTINGS_TABS.find((t) => t === rawTab) ?? 'appearance';
    return { view: 'settings', tab };
  }
  if (clean.startsWith('/app/')) {
    const rest = pathname.slice('/app/'.length);
    const slashIndex = rest.indexOf('/');
    const segment = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
    const rawSubpath = slashIndex === -1 ? '/' : rest.slice(slashIndex);
    const appKey = decodeAppKey(segment);
    if (!appKey) return { view: 'launcher' };
    return { view: 'app', appKey, path: `${normalizeAppPath(rawSubpath)}${search}${hash}` };
  }
  return { view: 'launcher' };
}

export function formatRoute(route: ShellRoute): string {
  switch (route.view) {
    case 'launcher':
      return '/';
    case 'attention':
      return '/attention';
    case 'settings':
      return route.tab === 'appearance' ? '/settings' : `/settings/${route.tab}`;
    case 'app': {
      const encoded = encodeAppKey(route.appKey);
      const sub = normalizeAppPath(route.path);
      return `/app/${encoded}${sub}`;
    }
  }
}

export interface Router {
  current(): ShellRoute;
  navigate(route: ShellRoute, options?: { replace?: boolean }): void;
  subscribe(fn: (route: ShellRoute) => void): Stop;
  appCurrent(app: AppKey): string;
  appGo(app: AppKey, path: string): void;
  appWatch(app: AppKey, fn: (path: string) => void): Stop;
  dispose(): void;
}

export function createBrowserRouter(): Router {
  let route = parseLocation(window.location.pathname, window.location.search, window.location.hash);
  const lastAppPaths = new Map<AppKey, string>();
  if (route.view === 'app') {
    lastAppPaths.set(route.appKey, route.path);
  }

  const listeners = new Set<(next: ShellRoute) => void>();
  const appListeners = new Map<AppKey, Set<(path: string) => void>>();

  const emit = (next: ShellRoute) => {
    route = next;
    if (next.view === 'app') {
      lastAppPaths.set(next.appKey, next.path);
      appListeners.get(next.appKey)?.forEach((fn) => fn(next.path));
    }
    listeners.forEach((fn) => fn(next));
  };

  const onPopState = () => {
    emit(parseLocation(window.location.pathname, window.location.search, window.location.hash));
  };
  window.addEventListener('popstate', onPopState);

  return {
    current: () => route,
    navigate(next, options) {
      const targetUrl = formatRoute(next);
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (targetUrl !== currentUrl) {
        if (options?.replace) {
          window.history.replaceState(null, '', targetUrl);
        } else {
          window.history.pushState(null, '', targetUrl);
        }
      }
      emit(next);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    appCurrent(app) {
      if (route.view === 'app' && route.appKey === app) return route.path;
      return lastAppPaths.get(app) ?? '/';
    },
    appGo(app, path) {
      const normalized = normalizeAppPath(path);
      lastAppPaths.set(app, normalized);
      this.navigate({ view: 'app', appKey: app, path: normalized });
    },
    appWatch(app, fn) {
      const set = appListeners.get(app) ?? new Set<(path: string) => void>();
      set.add(fn);
      appListeners.set(app, set);
      return () => {
        set.delete(fn);
        if (set.size === 0) appListeners.delete(app);
      };
    },
    dispose() {
      window.removeEventListener('popstate', onPopState);
      listeners.clear();
      appListeners.clear();
    },
  };
}
