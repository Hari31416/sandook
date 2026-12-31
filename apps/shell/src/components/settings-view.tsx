import type { AppInfo, Core } from '@sandook/core';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@sandook/ui';
import { Monitor, Moon, Sun } from 'lucide-react';
import type { SettingsTab, ThemePreference } from '../types';
import { BackupTab } from './backup-tab';
import { PluginsTab } from './plugins-tab';
import { StorageTab } from './storage-tab';

const THEME_OPTIONS: {
  value: ThemePreference;
  label: string;
  description: string;
  icon: typeof Sun;
}[] = [
  {
    value: 'light',
    label: 'Light',
    description: 'Cool steel background with dark slate ink.',
    icon: Sun,
  },
  {
    value: 'dark',
    label: 'Dark',
    description: 'Dark gunmetal background with light text.',
    icon: Moon,
  },
  {
    value: 'system',
    label: 'System',
    description: 'Follow your operating system setting.',
    icon: Monitor,
  },
];

export function SettingsView({
  core,
  apps,
  tab,
  themePreference,
  onChangeTab,
  onChangeTheme,
  onDataChanged,
}: {
  core: Core;
  apps: AppInfo[];
  tab: SettingsTab;
  themePreference: ThemePreference;
  onChangeTab: (tab: SettingsTab) => void;
  onChangeTheme: (pref: ThemePreference) => void;
  onDataChanged: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Settings</h1>

      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (
            next === 'appearance' ||
            next === 'storage' ||
            next === 'backup' ||
            next === 'plugins'
          ) {
            onChangeTab(next);
          }
        }}
      >
        <TabsList aria-label="Settings sections">
          <TabsTrigger value="appearance">Appearance</TabsTrigger>
          <TabsTrigger value="storage">Storage</TabsTrigger>
          <TabsTrigger value="backup">Backup</TabsTrigger>
          <TabsTrigger value="plugins">Plugins</TabsTrigger>
        </TabsList>

        <TabsContent value="appearance">
          <section className="flex flex-col gap-4" aria-labelledby="appearance-heading">
            <h2 id="appearance-heading" className="text-base font-semibold text-foreground">
              Theme
            </h2>
            <div
              role="radiogroup"
              aria-label="Theme"
              className="grid gap-px border border-border bg-border sm:grid-cols-3"
            >
              {THEME_OPTIONS.map((option) => {
                const Icon = option.icon;
                const checked = themePreference === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-label={option.label}
                    onClick={() => onChangeTheme(option.value)}
                    className={`flex flex-col items-start gap-2 p-4 text-left transition-colors cursor-pointer [@media(pointer:coarse)]:min-h-11 ${
                      checked
                        ? 'bg-primary-soft text-foreground ring-1 ring-inset ring-primary'
                        : 'bg-card text-foreground hover:bg-muted/60'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${checked ? 'text-primary' : 'text-muted-foreground'}`}
                      aria-hidden="true"
                    />
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-semibold">{option.label}</span>
                      <span className="text-xs text-muted-foreground">{option.description}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </TabsContent>

        <TabsContent value="storage">
          <StorageTab core={core} onDataChanged={onDataChanged} />
        </TabsContent>

        <TabsContent value="backup">
          <BackupTab core={core} onDataChanged={onDataChanged} />
        </TabsContent>

        <TabsContent value="plugins">
          <PluginsTab core={core} apps={apps} onDataChanged={onDataChanged} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
