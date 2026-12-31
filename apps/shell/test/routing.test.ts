// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBrowserRouter,
  decodeAppKey,
  encodeAppKey,
  formatRoute,
  parseLocation,
} from '../src/routing';

describe('routing helpers', () => {
  it('round-trips internal app keys cleanly', () => {
    const encoded = encodeAppKey('notes');
    expect(encoded).toBe('notes');
    expect(decodeAppKey(encoded)).toBe('notes');
  });

  it('round-trips plugin URL keys without slashes or dots', () => {
    const url = 'https://plugins.example.com/reading-list/manifest.json';
    const encoded = encodeAppKey(url);
    expect(encoded.startsWith('u-')).toBe(true);
    expect(encoded).not.toContain('/');
    expect(encoded).not.toContain('.');
    expect(encoded).not.toContain('%');
    expect(decodeAppKey(encoded)).toBe(url);
  });

  it('encodes internal keys that start with u- to avoid ambiguity', () => {
    expect(encodeAppKey('u-notes').startsWith('u-')).toBe(true);
    expect(decodeAppKey(encodeAppKey('u-notes'))).toBe('u-notes');
  });

  it('parses launcher, settings, attention and app routes', () => {
    expect(parseLocation('/')).toEqual({ view: 'launcher' });
    expect(parseLocation('/attention')).toEqual({ view: 'attention' });
    expect(parseLocation('/settings')).toEqual({ view: 'settings', tab: 'appearance' });
    expect(parseLocation('/settings/storage')).toEqual({ view: 'settings', tab: 'storage' });
    expect(parseLocation('/settings/unknown')).toEqual({ view: 'settings', tab: 'appearance' });

    expect(parseLocation('/app/journal/entry/e1')).toEqual({
      view: 'app',
      appKey: 'journal',
      path: '/entry/e1',
    });

    const pluginUrl = 'https://plugins.example.com/reading-list/manifest.json';
    const formatted = formatRoute({ view: 'app', appKey: pluginUrl, path: '/item/i1' });
    expect(parseLocation(formatted)).toEqual({
      view: 'app',
      appKey: pluginUrl,
      path: '/item/i1',
    });
  });

  it('preserves query strings and hashes inside app routes', () => {
    expect(parseLocation('/app/journal/search', '?q=monsoon', '#top')).toEqual({
      view: 'app',
      appKey: 'journal',
      path: '/search?q=monsoon#top',
    });
  });
});

describe('createBrowserRouter', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('syncs navigate, popstate, appCurrent, appGo and appWatch', () => {
    const router = createBrowserRouter();
    const shellListener = vi.fn();
    const appListener = vi.fn();
    const stopShell = router.subscribe(shellListener);
    const stopApp = router.appWatch('journal', appListener);

    expect(router.current()).toEqual({ view: 'launcher' });
    expect(router.appCurrent('journal')).toBe('/');

    router.appGo('journal', '/entry/e1');
    expect(window.location.pathname).toBe('/app/journal/entry/e1');
    expect(router.current()).toEqual({ view: 'app', appKey: 'journal', path: '/entry/e1' });
    expect(router.appCurrent('journal')).toBe('/entry/e1');
    expect(appListener).toHaveBeenLastCalledWith('/entry/e1');

    router.navigate({ view: 'settings', tab: 'backup' });
    expect(window.location.pathname).toBe('/settings/backup');
    // Remembers last path for journal.
    expect(router.appCurrent('journal')).toBe('/entry/e1');

    // Simulate browser back.
    window.history.replaceState(null, '', '/app/journal/entry/e2');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(router.current()).toEqual({ view: 'app', appKey: 'journal', path: '/entry/e2' });
    expect(appListener).toHaveBeenLastCalledWith('/entry/e2');
    expect(shellListener).toHaveBeenCalled();

    stopShell();
    stopApp();
    router.dispose();
  });
});
