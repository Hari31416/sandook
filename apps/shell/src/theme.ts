import type { Stop } from '@sandook/sdk';
import { getThemeTokens, PAINT_TOKENS, type Paint, type ResolvedTheme } from '@sandook/ui';
import type { ThemePreference } from './types';

const THEME_STORAGE_KEY = 'sandook.theme';

export interface ThemeController {
  getPreference(): ThemePreference;
  getResolved(): ResolvedTheme;
  setPreference(preference: ThemePreference): void;
  /** Colours the shell and every app to match the trunk. */
  setPaint(paint: Paint): void;
  subscribePreference(fn: (pref: ThemePreference, resolved: ResolvedTheme) => void): Stop;
  watchTokens(fn: (tokens: Record<string, string>) => void): Stop;
  dispose(): void;
}

function readStoredPreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
  return 'system';
}

function writeStoredPreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
}

function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemPrefersDark() ? 'dark' : 'light';
}

function applyDocumentTheme(
  preference: ThemePreference,
  resolved: ResolvedTheme,
  paint: Paint,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (preference === 'system') {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = preference;
  }
  root.style.colorScheme = resolved;
  // On the root, because dialogs are drawn outside the shell's own element.
  for (const name of Object.keys(PAINT_TOKENS.blue.light)) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(PAINT_TOKENS[paint][resolved])) {
    root.style.setProperty(name, value);
  }
}

export function createThemeController(initial?: ThemePreference): ThemeController {
  let preference: ThemePreference = initial ?? readStoredPreference();
  let resolved: ResolvedTheme = resolveTheme(preference);
  let paint: Paint = 'green';

  const prefListeners = new Set<(pref: ThemePreference, res: ResolvedTheme) => void>();
  const tokenListeners = new Set<(tokens: Record<string, string>) => void>();

  applyDocumentTheme(preference, resolved, paint);

  const sendTokens = () => tokenListeners.forEach((fn) => fn(getThemeTokens(resolved, paint)));

  const notify = () => {
    const nextResolved = resolveTheme(preference);
    const themeChanged = nextResolved !== resolved;
    resolved = nextResolved;
    applyDocumentTheme(preference, resolved, paint);
    prefListeners.forEach((fn) => fn(preference, resolved));
    if (themeChanged) sendTokens();
  };

  const media =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : undefined;

  const onMediaChange = () => {
    if (preference === 'system') notify();
  };
  media?.addEventListener('change', onMediaChange);

  return {
    getPreference: () => preference,
    getResolved: () => resolved,
    setPreference(next) {
      preference = next;
      writeStoredPreference(next);
      notify();
    },
    setPaint(next) {
      if (next === paint) return;
      paint = next;
      applyDocumentTheme(preference, resolved, paint);
      sendTokens();
    },
    subscribePreference(fn) {
      prefListeners.add(fn);
      return () => {
        prefListeners.delete(fn);
      };
    },
    watchTokens(fn) {
      tokenListeners.add(fn);
      fn(getThemeTokens(resolved, paint));
      return () => {
        tokenListeners.delete(fn);
      };
    },
    dispose() {
      media?.removeEventListener('change', onMediaChange);
      prefListeners.clear();
      tokenListeners.clear();
    },
  };
}
