export type ResolvedTheme = 'light' | 'dark';

export const THEME_TOKENS_LIGHT: Readonly<Record<string, string>> = {
  '--sandook-bg': '#f3f5f5',
  '--sandook-surface': '#ffffff',
  '--sandook-surface-sunken': '#e7ebeb',
  '--sandook-border': '#ccd3d4',
  '--sandook-border-strong': '#9aa5a7',
  '--sandook-text': '#13191a',
  '--sandook-text-muted': '#4b5759',
  '--sandook-accent': '#0f4c54',
  '--sandook-accent-hover': '#0a3a41',
  '--sandook-accent-soft': '#dfecee',
  '--sandook-accent-fg': '#ffffff',
  '--sandook-danger': '#a82424',
  '--sandook-danger-soft': '#f6e6e6',
  '--sandook-danger-fg': '#ffffff',
  '--sandook-success': '#1b5c48',
  '--sandook-success-soft': '#e2efea',
  '--sandook-warning': '#854d0e',
  '--sandook-warning-soft': '#f6eee0',
  '--sandook-focus': '#0f4c54',
  '--sandook-radius': '3px',
  '--sandook-font-sans': "'Mukta', system-ui, sans-serif",
  '--sandook-font-display': "'Barlow Condensed', 'Mukta', system-ui, sans-serif",
  '--sandook-font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
  'color-scheme': 'light',
};

export const THEME_TOKENS_DARK: Readonly<Record<string, string>> = {
  '--sandook-bg': '#101415',
  '--sandook-surface': '#171c1e',
  '--sandook-surface-sunken': '#0b0e0f',
  '--sandook-border': '#283033',
  '--sandook-border-strong': '#404b4f',
  '--sandook-text': '#eaf0f0',
  '--sandook-text-muted': '#9aa7a9',
  '--sandook-accent': '#4fa8b3',
  '--sandook-accent-hover': '#67bac4',
  '--sandook-accent-soft': '#142d31',
  '--sandook-accent-fg': '#0b1517',
  '--sandook-danger': '#ee8181',
  '--sandook-danger-soft': '#301b1b',
  '--sandook-danger-fg': '#180909',
  '--sandook-success': '#6ec4a7',
  '--sandook-success-soft': '#132821',
  '--sandook-warning': '#e6b566',
  '--sandook-warning-soft': '#2c2314',
  '--sandook-focus': '#4fa8b3',
  '--sandook-radius': '3px',
  '--sandook-font-sans': "'Mukta', system-ui, sans-serif",
  '--sandook-font-display': "'Barlow Condensed', 'Mukta', system-ui, sans-serif",
  '--sandook-font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
  'color-scheme': 'dark',
};

/** Returns a fresh token map matching the active shell theme, suitable for `sdk.theme.watch`. */
export function getThemeTokens(theme: ResolvedTheme): Record<string, string> {
  return { ...(theme === 'dark' ? THEME_TOKENS_DARK : THEME_TOKENS_LIGHT) };
}
