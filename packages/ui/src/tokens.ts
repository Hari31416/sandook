export type ResolvedTheme = 'light' | 'dark';

export const THEME_TOKENS_LIGHT: Readonly<Record<string, string>> = {
  '--sandook-bg': '#faf5ec',
  '--sandook-surface': '#fffdf8',
  '--sandook-surface-sunken': '#f1e9dc',
  '--sandook-border': '#e5dac8',
  '--sandook-border-strong': '#ccbca4',
  '--sandook-text': '#241b15',
  '--sandook-text-muted': '#695a4c',
  '--sandook-accent': '#c84624',
  '--sandook-accent-hover': '#b03a1b',
  '--sandook-accent-soft': '#fceae3',
  '--sandook-accent-fg': '#ffffff',
  '--sandook-danger': '#b82525',
  '--sandook-danger-soft': '#fce8e8',
  '--sandook-danger-fg': '#ffffff',
  '--sandook-success': '#1d6b4c',
  '--sandook-success-soft': '#e3f3ec',
  '--sandook-warning': '#9a5b08',
  '--sandook-warning-soft': '#fef2d8',
  '--sandook-focus': '#c84624',
  '--sandook-radius': '12px',
  '--sandook-font-sans': "'Mukta', system-ui, sans-serif",
  '--sandook-font-display': "'Mukta', system-ui, sans-serif",
  '--sandook-font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
  'color-scheme': 'light',
};

export const THEME_TOKENS_DARK: Readonly<Record<string, string>> = {
  '--sandook-bg': '#171210',
  '--sandook-surface': '#221b17',
  '--sandook-surface-sunken': '#110d0b',
  '--sandook-border': '#372d26',
  '--sandook-border-strong': '#514237',
  '--sandook-text': '#f8f1e7',
  '--sandook-text-muted': '#bda997',
  '--sandook-accent': '#f07c56',
  '--sandook-accent-hover': '#f59575',
  '--sandook-accent-soft': '#3b2017',
  '--sandook-accent-fg': '#1c0e09',
  '--sandook-danger': '#f68d8d',
  '--sandook-danger-soft': '#381a1a',
  '--sandook-danger-fg': '#1f0808',
  '--sandook-success': '#74d1a7',
  '--sandook-success-soft': '#162e23',
  '--sandook-warning': '#f4c35e',
  '--sandook-warning-soft': '#342710',
  '--sandook-focus': '#f07c56',
  '--sandook-radius': '12px',
  '--sandook-font-sans': "'Mukta', system-ui, sans-serif",
  '--sandook-font-display': "'Mukta', system-ui, sans-serif",
  '--sandook-font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
  'color-scheme': 'dark',
};

/** Returns a fresh token map matching the active shell theme, suitable for `sdk.theme.watch`. */
export function getThemeTokens(theme: ResolvedTheme): Record<string, string> {
  return { ...(theme === 'dark' ? THEME_TOKENS_DARK : THEME_TOKENS_LIGHT) };
}
