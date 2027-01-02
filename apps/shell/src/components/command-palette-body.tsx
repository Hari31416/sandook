import type { ActionChoice, Core } from '@sandook/core';
import type { Hit } from '@sandook/sdk';
import { CornerDownLeft, FileUp, Search, Settings } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../format';
import type { DroppedFileSet, ShellRoute } from '../types';
import { openWebsite, type Tile } from '../websites';
import { AppIcon } from './brand-mark';

type PaletteItem =
  | { id: string; group: 'Actions for file'; label: string; meta: string; run: () => void }
  | { id: string; group: 'Apps'; label: string; meta: string; app: Tile; run: () => void }
  | {
      id: string;
      group: 'Search results';
      label: string;
      meta: string;
      snippet: string;
      run: () => void;
    }
  | { id: string; group: 'Shell'; label: string; meta: string; run: () => void };

export function CommandPaletteBody({
  core,
  apps,
  dropped,
  initialQuery = '',
  onTakePendingQuery,
  onClose,
  onNavigate,
  onRunDroppedAction,
}: {
  core: Core;
  apps: Tile[];
  dropped: DroppedFileSet | undefined;
  initialQuery?: string | undefined;
  onTakePendingQuery?: (() => string) | undefined;
  onClose: () => void;
  onNavigate: (route: ShellRoute) => void;
  onRunDroppedAction: (choice: ActionChoice) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [hits, setHits] = useState<Hit[]>([]);
  const [searchError, setSearchError] = useState<string | undefined>(undefined);
  const [searching, setSearching] = useState(false);
  const [fileChoices, setFileChoices] = useState<ActionChoice[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const captured = onTakePendingQuery?.();
    if (captured) {
      setQuery(captured);
    }
    const input = inputRef.current;
    if (input) {
      input.focus();
      const length = (captured || input.value).length;
      input.setSelectionRange(length, length);
    }
  }, [onTakePendingQuery]);

  useEffect(() => {
    if (!dropped || dropped.mimes.length === 0) {
      setFileChoices([]);
      return;
    }
    let active = true;
    core.actions
      .matching(dropped.mimes)
      .then((choices) => {
        if (active) setFileChoices(choices);
      })
      .catch(() => {
        if (active) setFileChoices([]);
      });
    return () => {
      active = false;
    };
  }, [core, dropped]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      setSearchError(undefined);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    setSearchError(undefined);
    const timer = window.setTimeout(() => {
      core
        .search(trimmed, { limit: 12 })
        .then((results) => {
          if (active) setHits(results);
        })
        .catch((err: unknown) => {
          if (active) {
            setHits([]);
            setSearchError(errorMessage(err, 'Search failed.'));
          }
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [core, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    for (const choice of fileChoices) {
      const label = choice.action.title;
      if (q && !label.toLowerCase().includes(q) && !choice.appName.toLowerCase().includes(q)) {
        continue;
      }
      list.push({
        id: `action:${choice.app}:${choice.action.id}`,
        group: 'Actions for file',
        label,
        meta: choice.appName,
        run: () => {
          onClose();
          onRunDroppedAction(choice);
        },
      });
    }

    for (const app of apps) {
      if (
        q &&
        !app.manifest.name.toLowerCase().includes(q) &&
        !(app.manifest.description ?? '').toLowerCase().includes(q)
      ) {
        continue;
      }
      list.push({
        id: `app:${app.key}`,
        group: 'Apps',
        label: app.manifest.name,
        meta: app.manifest.description ?? '',
        app,
        run: () => {
          onClose();
          if (app.url) openWebsite(app.url);
          else onNavigate({ view: 'app', appKey: app.key, path: '/' });
        },
      });
    }

    for (const hit of hits) {
      const appName = apps.find((a) => a.key === hit.app)?.manifest.name ?? hit.app;
      list.push({
        id: `hit:${hit.app}:${hit.route}`,
        group: 'Search results',
        label: hit.title,
        meta: appName,
        snippet: hit.snippet,
        run: () => {
          onClose();
          onNavigate({ view: 'app', appKey: hit.app, path: hit.route });
        },
      });
    }

    const shellCommands: { id: string; label: string; meta: string; route: ShellRoute }[] = [
      {
        id: 'cmd:settings',
        label: 'Settings: Appearance',
        meta: 'Settings',
        route: { view: 'settings', tab: 'appearance' },
      },
      {
        id: 'cmd:storage',
        label: 'Settings: Storage',
        meta: 'Settings',
        route: { view: 'settings', tab: 'storage' },
      },
      {
        id: 'cmd:models',
        label: 'Settings: Models',
        meta: 'Settings',
        route: { view: 'settings', tab: 'models' },
      },
      {
        id: 'cmd:backup',
        label: 'Settings: Backup',
        meta: 'Settings',
        route: { view: 'settings', tab: 'backup' },
      },
      {
        id: 'cmd:websites',
        label: 'Settings: Websites',
        meta: 'Settings',
        route: { view: 'settings', tab: 'websites' },
      },
      {
        id: 'cmd:plugins',
        label: 'Settings: Plugins',
        meta: 'Settings',
        route: { view: 'settings', tab: 'plugins' },
      },
    ];
    for (const cmd of shellCommands) {
      if (q && !cmd.label.toLowerCase().includes(q)) continue;
      list.push({
        id: cmd.id,
        group: 'Shell',
        label: cmd.label,
        meta: cmd.meta,
        run: () => {
          onClose();
          onNavigate(cmd.route);
        },
      });
    }

    return list;
  }, [apps, fileChoices, hits, onClose, onNavigate, onRunDroppedAction, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length, query]);

  // Scrolls from the key handler only, so that hovering never moves the list.
  const moveActive = (step: 1 | -1) => {
    const next = items[(activeIndex + step + items.length) % items.length];
    if (!next) return;
    setActiveIndex(items.indexOf(next));
    document.getElementById(next.id)?.scrollIntoView?.({ block: 'nearest' });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === 'Enter') {
      const selected = items[activeIndex];
      if (selected) {
        event.preventDefault();
        selected.run();
      }
    }
  };

  const groups: PaletteItem['group'][] = ['Actions for file', 'Apps', 'Search results', 'Shell'];

  return (
    <div onKeyDown={onKeyDown}>
      <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
        <Search className="h-4.5 w-4.5 shrink-0 text-primary" aria-hidden="true" />
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls="sandook-palette-list"
          aria-autocomplete="list"
          aria-activedescendant={items[activeIndex]?.id}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search apps and records..."
          className="w-full bg-transparent text-lg text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
        />
        <kbd className="font-sans text-sm text-muted-foreground">Esc</kbd>
      </div>

      <div
        id="sandook-palette-list"
        role="listbox"
        className="max-h-[min(60vh,420px)] overflow-y-auto p-2"
      >
        {searchError ? (
          <p role="alert" className="px-3 py-2 text-xs font-medium text-destructive">
            {searchError}
          </p>
        ) : null}

        {items.length === 0 && !searching ? (
          <p className="px-3 py-9 text-center text-sm text-muted-foreground">
            No matching apps or records.
          </p>
        ) : null}

        {groups.map((group) => {
          const entries = items
            .map((item, index) => ({ item, index }))
            .filter(({ item }) => item.group === group);
          if (entries.length === 0) return null;

          return (
            <div key={group} className="pb-2 last:pb-0">
              <div className="px-3 pb-1 pt-2 text-sm text-muted-foreground">{group}</div>
              {entries.map(({ item, index }) => {
                const active = index === activeIndex;
                return (
                  <button
                    key={item.id}
                    id={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    // Not onMouseEnter, which also fires when the list scrolls under a resting pointer.
                    onMouseMove={() => setActiveIndex(index)}
                    onClick={item.run}
                    className={`flex w-full scroll-mb-2 scroll-mt-10 items-center gap-3 rounded-md px-3 py-2 text-left text-base transition-colors cursor-pointer [@media(pointer:coarse)]:min-h-11 ${
                      active ? 'bg-primary-soft text-foreground' : 'text-foreground'
                    }`}
                  >
                    {item.group === 'Apps' ? (
                      <AppIcon app={item.app} size="sm" />
                    ) : item.group === 'Actions for file' ? (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-primary-soft text-primary">
                        <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    ) : item.group === 'Shell' ? (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-muted text-muted-foreground">
                        <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    ) : (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-muted text-muted-foreground">
                        <Search className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{item.label}</div>
                      {item.group === 'Search results' && item.snippet ? (
                        <div className="truncate text-xs text-muted-foreground">{item.snippet}</div>
                      ) : null}
                    </div>
                    <span className="max-w-1/2 shrink-0 truncate text-sm text-muted-foreground">
                      {item.meta}
                    </span>
                    {active ? (
                      <CornerDownLeft
                        className="h-3.5 w-3.5 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          );
        })}

        {searching ? <p className="px-3 py-2 text-xs text-muted-foreground">Searching...</p> : null}
      </div>
    </div>
  );
}
