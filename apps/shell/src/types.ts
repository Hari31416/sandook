import type { AppKey } from '@sandook/core';

export type ThemePreference = 'light' | 'dark' | 'system';

export type SettingsTab =
  'appearance' | 'sync' | 'storage' | 'models' | 'backup' | 'websites' | 'plugins';

export type ShellRoute =
  | { view: 'launcher' }
  | { view: 'settings'; tab: SettingsTab }
  | { view: 'attention' }
  | { view: 'app'; appKey: AppKey; path: string };

export interface DroppedFileSet {
  id: string;
  files: File[];
  mimes: string[];
}

export interface ActionProgressState {
  id: string;
  appName: string;
  actionTitle: string;
  done: number;
  total: number | undefined;
  status: 'running' | 'done' | 'cancelled' | 'error';
  errorMessage: string | undefined;
  cancel: () => void;
}
