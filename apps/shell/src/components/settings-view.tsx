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
  swatch: 'light' | 'dark' | 'system';
}[] = [
  {
    value: 'light',
    label: 'Light',
    description: 'Sunlit cream paper with warm coral ink.',
    icon: Sun,
    swatch: 'light',
  },
  {
    value: 'dark',
    label: 'Dark',
    description: 'Cozy espresso desk with soft apricot light.',
    icon: Moon,
    swatch: 'dark',
  },
  {
    value: 'system',
    label: 'System',
    description: 'Follow your operating system setting.',
    icon: Monitor,
    swatch: 'system',
  },
];

function ThemeSwatch({ mode }: { mode: 'light' | 'dark' | 'system' }) {
  if (mode === 'system') {
    return (
      <div
        aria-hidden="true"
        className="relative h-14 w-full overflow-hidden rounded-sm border border-border/80"
      >
        <div className="absolute inset-0 bg-[#faf5ec]">
          <div className="h-full w-1/3 bg-[#f2e9dc] border-r border-[#e3d6c2]" />
          <div className="absolute left-[42%] top-2.5 h-2 w-8 rounded-full bg-[#c84624]" />
          <div className="absolute left-[42%] top-6 h-5 w-[48%] rounded-[6px] border border-[#e5dac8] bg-[#fffdf8]" />
        </div>
        <div
          className="absolute inset-0 bg-[#171210]"
          style={{ clipPath: 'polygon(58% 0, 100% 0, 100% 100%, 40% 100%)' }}
        >
          <div className="absolute right-2.5 top-2.5 h-2 w-7 rounded-full bg-[#f07c56]" />
          <div className="absolute right-2.5 top-6 h-5 w-10 rounded-[6px] border border-[#372d26] bg-[#221b17]" />
        </div>
      </div>
    );
  }

  const isDark = mode === 'dark';
  return (
    <div
      aria-hidden="true"
      className={`relative flex h-14 w-full overflow-hidden rounded-sm border ${
        isDark ? 'border-[#372d26] bg-[#171210]' : 'border-[#e5dac8] bg-[#faf5ec]'
      }`}
    >
      <div
        className={`flex h-full w-1/3 flex-col gap-1.5 border-r p-2 ${
          isDark ? 'border-[#322821] bg-[#1d1613]' : 'border-[#e3d6c2] bg-[#f2e9dc]'
        }`}
      >
        <div className={`h-2 w-2 rounded-full ${isDark ? 'bg-[#f07c56]' : 'bg-[#c84624]'}`} />
        <div className={`h-1.5 w-full rounded-full ${isDark ? 'bg-[#332720]' : 'bg-[#fffdf8]'}`} />
        <div className={`h-1.5 w-3/4 rounded-full ${isDark ? 'bg-[#2b211b]' : 'bg-[#e8dcc9]'}`} />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2.5">
        <div className={`h-2 w-10 rounded-full ${isDark ? 'bg-[#f07c56]' : 'bg-[#c84624]'}`} />
        <div
          className={`flex-1 rounded-[6px] border ${
            isDark ? 'border-[#372d26] bg-[#221b17]' : 'border-[#e5dac8] bg-[#fffdf8]'
          }`}
        />
      </div>
    </div>
  );
}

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
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-7">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Make Sandook feel like yours, and keep your data safe.
        </p>
      </header>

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
          <section
            className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 shadow-[var(--sandook-shadow-sm)] sm:p-6"
            aria-labelledby="appearance-heading"
          >
            <h2 id="appearance-heading" className="text-base font-bold text-foreground">
              Theme
            </h2>
            <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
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
                    className={`flex flex-col items-start gap-3 rounded-md border p-3.5 text-left transition-[border-color,background-color,box-shadow,transform] cursor-pointer active:scale-[0.99] [@media(pointer:coarse)]:min-h-11 ${
                      checked
                        ? 'border-primary bg-primary-soft/65 text-foreground shadow-[var(--sandook-shadow-sm)] ring-1 ring-primary/35'
                        : 'border-border bg-background/60 text-foreground hover:border-border-strong hover:bg-card'
                    }`}
                  >
                    <ThemeSwatch mode={option.swatch} />
                    <div className="flex flex-col gap-0.5">
                      <span className="inline-flex items-center gap-1.5 text-sm font-bold">
                        <Icon
                          className={`h-3.5 w-3.5 ${
                            checked ? 'text-primary' : 'text-muted-foreground'
                          }`}
                          aria-hidden="true"
                        />
                        {option.label}
                      </span>
                      <span className="text-xs leading-snug text-muted-foreground">
                        {option.description}
                      </span>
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
