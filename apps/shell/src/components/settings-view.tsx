import type { AppInfo, Core, Website } from '@sandook/core';
import { cn, Input, Label, Tabs, TabsContent, TabsList, TabsTrigger } from '@sandook/ui';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { PAINTS, type Personal } from '../personal';
import { SETTINGS_TABS } from '../routing';
import type { SettingsTab, ThemePreference } from '../types';
import { BackupTab } from './backup-tab';
import { ModelsTab } from './models-tab';
import { PluginsTab } from './plugins-tab';
import { StorageTab } from './storage-tab';
import { SyncTab } from './sync-tab';
import { WebsitesTab } from './websites-tab';

const THEME_OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

const CHOICE =
  'flex cursor-pointer items-center gap-2.5 rounded-md border-2 px-3 py-2 font-medium transition-colors [@media(pointer:coarse)]:min-h-11';
const choiceState = (checked: boolean) =>
  checked
    ? 'border-primary bg-primary-soft text-foreground'
    : 'border-border bg-card text-foreground hover:border-border-strong';

function AppearanceTab({
  themePreference,
  personal,
  onChangeTheme,
  onChangePersonal,
}: {
  themePreference: ThemePreference;
  personal: Personal;
  onChangeTheme: (pref: ThemePreference) => void;
  onChangePersonal: (patch: Partial<Personal>) => void;
}) {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex max-w-sm flex-col gap-2">
        <Label htmlFor="personal-name" className="text-lg font-semibold">
          Your name
        </Label>
        <Input
          id="personal-name"
          value={personal.name}
          maxLength={40}
          autoComplete="given-name"
          aria-describedby="personal-name-hint"
          onChange={(event) => onChangePersonal({ name: event.target.value })}
        />
        <p id="personal-name-hint" className="text-sm text-muted-foreground">
          We use this to greet you on the home screen. It is saved only in this browser.
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Trunk paint</h2>
        <div role="radiogroup" aria-label="Trunk paint" className="flex flex-wrap gap-2.5">
          {PAINTS.map((paint) => {
            const checked = personal.paint === paint.value;
            return (
              <button
                key={paint.value}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => onChangePersonal({ paint: paint.value })}
                className={cn(CHOICE, choiceState(checked))}
              >
                <span
                  aria-hidden="true"
                  data-paint={paint.value}
                  className="h-7 w-7 rounded-sm bg-enamel ring-2 ring-inset ring-primary-warm"
                />
                {paint.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Theme</h2>
        <div role="radiogroup" aria-label="Theme" className="flex flex-wrap gap-2.5">
          {THEME_OPTIONS.map(({ value, label, icon: Icon }) => {
            const checked = themePreference === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => onChangeTheme(value)}
                className={cn(CHOICE, choiceState(checked))}
              >
                <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function SettingsView({
  core,
  apps,
  websites,
  tab,
  themePreference,
  personal,
  onChangeTab,
  onChangeTheme,
  onChangePersonal,
  onDataChanged,
}: {
  core: Core;
  apps: AppInfo[];
  websites: Website[];
  tab: SettingsTab;
  themePreference: ThemePreference;
  personal: Personal;
  onChangeTab: (tab: SettingsTab) => void;
  onChangeTheme: (pref: ThemePreference) => void;
  onChangePersonal: (patch: Partial<Personal>) => void;
  onDataChanged: () => void;
}) {
  /** Of a plugin that only another device has. */
  const [installUrl, setInstallUrl] = useState('');

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-4xl text-foreground">Settings</h1>
      </header>

      <Tabs
        value={tab}
        onValueChange={(next) => {
          const known = SETTINGS_TABS.find((each) => each === next);
          if (known) onChangeTab(known);
        }}
      >
        <TabsList aria-label="Settings sections">
          <TabsTrigger value="appearance">Appearance</TabsTrigger>
          <TabsTrigger value="sync">Sync</TabsTrigger>
          <TabsTrigger value="storage">Storage</TabsTrigger>
          <TabsTrigger value="models">Models</TabsTrigger>
          <TabsTrigger value="backup">Backup</TabsTrigger>
          <TabsTrigger value="websites">Websites</TabsTrigger>
          <TabsTrigger value="plugins">Plugins</TabsTrigger>
        </TabsList>

        <TabsContent value="appearance">
          <AppearanceTab
            themePreference={themePreference}
            personal={personal}
            onChangeTheme={onChangeTheme}
            onChangePersonal={onChangePersonal}
          />
        </TabsContent>

        <TabsContent value="sync">
          <SyncTab core={core} apps={apps} />
        </TabsContent>

        <TabsContent value="storage">
          <StorageTab
            core={core}
            onDataChanged={onDataChanged}
            onShowModels={() => onChangeTab('models')}
            onInstall={(url) => {
              setInstallUrl(url);
              onChangeTab('plugins');
            }}
          />
        </TabsContent>

        <TabsContent value="models">
          <ModelsTab core={core} />
        </TabsContent>

        <TabsContent value="backup">
          <BackupTab core={core} onDataChanged={onDataChanged} />
        </TabsContent>

        <TabsContent value="websites">
          <WebsitesTab core={core} websites={websites} />
        </TabsContent>

        <TabsContent value="plugins">
          <PluginsTab
            core={core}
            apps={apps}
            initialUrl={installUrl}
            onDataChanged={onDataChanged}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
