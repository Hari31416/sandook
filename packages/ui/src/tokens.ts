export type ResolvedTheme = 'light' | 'dark';

export const THEME_TOKENS_LIGHT: Readonly<Record<string, string>> = {
  '--sandook-bg': '#f2f6f3',
  '--sandook-surface': '#ffffff',
  '--sandook-surface-sunken': '#e6eeea',
  '--sandook-border': '#d3dfd9',
  '--sandook-border-strong': '#a5b8af',
  '--sandook-text': '#10231e',
  '--sandook-text-muted': '#4b6058',
  '--sandook-accent': '#0c6a57',
  '--sandook-accent-hover': '#095545',
  '--sandook-accent-soft': '#d9f0e8',
  '--sandook-accent-fg': '#ffffff',
  '--sandook-danger': '#b42318',
  '--sandook-danger-soft': '#fdeae7',
  '--sandook-danger-fg': '#ffffff',
  '--sandook-success': '#3a7015',
  '--sandook-success-soft': '#e6f3d8',
  '--sandook-warning': '#8a5200',
  '--sandook-warning-soft': '#fff0cc',
  '--sandook-focus': '#0c6a57',
  '--sandook-radius': '10px',
  '--sandook-font-sans': "'Anek Latin Variable', 'Anek Devanagari Variable', system-ui, sans-serif",
  '--sandook-font-display': "'Yatra One', 'Anek Latin Variable', system-ui, sans-serif",
  '--sandook-font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
  'color-scheme': 'light',
};

export const THEME_TOKENS_DARK: Readonly<Record<string, string>> = {
  '--sandook-bg': '#0d1513',
  '--sandook-surface': '#16211e',
  '--sandook-surface-sunken': '#0a100f',
  '--sandook-border': '#26352f',
  '--sandook-border-strong': '#435a51',
  '--sandook-text': '#eef5f1',
  '--sandook-text-muted': '#9fb5ac',
  '--sandook-accent': '#63d4b7',
  '--sandook-accent-hover': '#85e2ca',
  '--sandook-accent-soft': '#133a30',
  '--sandook-accent-fg': '#06211a',
  '--sandook-danger': '#ff9d92',
  '--sandook-danger-soft': '#3d1a16',
  '--sandook-danger-fg': '#2a0804',
  '--sandook-success': '#a5d876',
  '--sandook-success-soft': '#22340f',
  '--sandook-warning': '#ffcb61',
  '--sandook-warning-soft': '#38290a',
  '--sandook-focus': '#63d4b7',
  '--sandook-radius': '10px',
  '--sandook-font-sans': "'Anek Latin Variable', 'Anek Devanagari Variable', system-ui, sans-serif",
  '--sandook-font-display': "'Yatra One', 'Anek Latin Variable', system-ui, sans-serif",
  '--sandook-font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace",
  'color-scheme': 'dark',
};

/** Returns a fresh token map matching the active shell theme, suitable for `sdk.theme.watch`. */
export function getThemeTokens(theme: ResolvedTheme): Record<string, string> {
  return { ...(theme === 'dark' ? THEME_TOKENS_DARK : THEME_TOKENS_LIGHT) };
}
