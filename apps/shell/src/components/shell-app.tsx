import type {
  ActionChoice,
  AppInfo,
  Conflict,
  Core,
  CoreTopic,
  HeldRecord,
  Persistence,
  Website,
} from '@sandook/core';
import { SdkError } from '@sandook/sdk';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { errorMessage, isApplePlatform } from '../format';
import { createPersonalController } from '../personal';
import type { Router } from '../routing';
import type { ShellHooksController } from '../shell-hooks';
import type { SidebarController } from '../sidebar';
import type { ThemeController } from '../theme';
import type { DroppedFileSet, ShellRoute, ThemePreference } from '../types';
import { websiteTile, type Tile } from '../websites';
import { AppHost } from './app-host';
import { DropOverlay } from './drop-overlay';
import { HooksDialogs } from './hooks-dialogs';
import { LauncherView } from './launcher-view';
import { LazySlot, useRetryableLazy } from './lazy-boundary';
import { PersistenceBanner } from './persistence-banner';
import { ShellLayout } from './shell-layout';

const loadSettingsView = async () => {
  const mod = await import('./settings-view');
  return { default: mod.SettingsView };
};

const loadAttentionView = async () => {
  const mod = await import('./attention-view');
  return { default: mod.AttentionView };
};

const loadCommandPalette = async () => {
  const mod = await import('./command-palette');
  return { default: mod.CommandPalette };
};

const loadDroppedFilesDialog = async () => {
  const mod = await import('./dropped-files-dialog');
  return { default: mod.DroppedFilesDialog };
};

const WATCH_COALESCE_MS = 50;

export function ShellApp({
  core,
  router,
  theme,
  sidebar,
  hooksController,
}: {
  core: Core;
  router: Router;
  theme: ThemeController;
  sidebar?: SidebarController | undefined;
  hooksController: ShellHooksController;
}) {
  const [route, setRoute] = useState<ShellRoute>(() => router.current());
  const [themePref, setThemePref] = useState<ThemePreference>(() => theme.getPreference());

  const [personalController] = useState(createPersonalController);
  const personal = useSyncExternalStore(personalController.subscribe, personalController.get);
  const shortcutLabel = isApplePlatform() ? '⌘K' : 'Ctrl K';

  const [apps, setApps] = useState<AppInfo[]>([]);
  const [websites, setWebsites] = useState<Website[]>([]);
  const tiles = useMemo<Tile[]>(() => [...apps, ...websites.map(websiteTile)], [apps, websites]);
  const [appsLoading, setAppsLoading] = useState(true);
  const [appsError, setAppsError] = useState<string | undefined>(undefined);

  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [held, setHeld] = useState<HeldRecord[]>([]);
  const [hasData, setHasData] = useState(false);
  const [persistence, setPersistence] = useState<Persistence | undefined>(undefined);
  const [initialLoaded, setInitialLoaded] = useState(false);

  const [persistBusy, setPersistBusy] = useState(false);
  const [persistRefused, setPersistRefused] = useState(false);
  const [persistError, setPersistError] = useState<string | undefined>(undefined);
  const [persistDismissed, setPersistDismissed] = useState(false);

  const [SettingsView, retrySettings] = useRetryableLazy(loadSettingsView);
  const [AttentionView, retryAttention] = useRetryableLazy(loadAttentionView);
  const [CommandPalette, retryPalette] = useRetryableLazy(loadCommandPalette);
  const [DroppedFilesDialog, retryDropDialog] = useRetryableLazy(loadDroppedFilesDialog);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteLoaded, setPaletteLoaded] = useState(false);
  const [paletteReady, setPaletteReady] = useState(false);
  const [paletteFailed, setPaletteFailed] = useState(false);
  const [pendingQuery, setPendingQuery] = useState('');
  const pendingQueryRef = useRef('');

  const clearPendingQuery = useCallback(() => {
    pendingQueryRef.current = '';
    setPendingQuery('');
  }, []);

  const openPalette = useCallback(() => {
    setPaletteFailed(false);
    setPaletteLoaded(true);
    setPaletteOpen(true);
  }, []);

  const handlePaletteOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        setPaletteFailed(false);
        setPaletteLoaded(true);
        setPaletteOpen(true);
      } else {
        setPaletteOpen(false);
        clearPendingQuery();
        if (paletteFailed) {
          setPaletteFailed(false);
          setPaletteLoaded(false);
          retryPalette();
        }
      }
    },
    [clearPendingQuery, paletteFailed, retryPalette],
  );

  const handlePaletteError = useCallback(() => {
    setPaletteFailed(true);
    clearPendingQuery();
  }, [clearPendingQuery]);

  const handlePaletteRetry = useCallback(() => {
    setPaletteFailed(false);
    retryPalette();
  }, [retryPalette]);

  const takePendingQuery = useCallback(() => {
    const captured = pendingQueryRef.current;
    pendingQueryRef.current = '';
    setPendingQuery('');
    setPaletteReady(true);
    return captured;
  }, []);

  const dragDepth = useRef(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [dropped, setDropped] = useState<DroppedFileSet | undefined>(undefined);
  const [dropDialogOpen, setDropDialogOpen] = useState(false);
  const [dropChoices, setDropChoices] = useState<ActionChoice[]>([]);
  const [dropLoading, setDropLoading] = useState(false);
  const [dropError, setDropError] = useState<string | undefined>(undefined);
  const dropSeq = useRef(0);

  const hasDataRef = useRef(false);
  const persistenceRef = useRef<Persistence | undefined>(undefined);
  hasDataRef.current = hasData;
  persistenceRef.current = persistence;

  const dirtyTopics = useRef<Set<CoreTopic>>(new Set());
  const flushTimer = useRef<number | undefined>(undefined);

  useEffect(() => router.subscribe(setRoute), [router]);
  // Before the first paint, so the green theme does not flash.
  useLayoutEffect(() => theme.setPaint(personal.paint), [theme, personal.paint]);
  useEffect(() => theme.subscribePreference((pref) => setThemePref(pref)), [theme]);

  const checkHasData = useCallback(async () => {
    const usage = await core.storage.usage();
    const saved =
      usage.apps.some((entry) => entry.records > 0 || entry.fileBytes > 0) ||
      usage.unusedFileBytes > 0;
    setHasData(saved);
    hasDataRef.current = saved;
    return saved;
  }, [core]);

  const loadAttention = useCallback(async () => {
    const [nextConflicts, nextHeld] = await Promise.all([core.conflicts(), core.held()]);
    setConflicts(nextConflicts);
    setHeld(nextHeld);
  }, [core]);

  const loadApps = useCallback(async () => {
    const nextApps = await core.apps.list();
    setApps(nextApps);
    setAppsError(undefined);
    return nextApps;
  }, [core]);

  const loadWebsites = useCallback(async () => {
    setWebsites(await core.websites.list());
  }, [core]);

  const loadPersistence = useCallback(async () => {
    const nextPersistence = await core.storage.persistence();
    setPersistence(nextPersistence);
    persistenceRef.current = nextPersistence;
    return nextPersistence;
  }, [core]);

  const loadInitial = useCallback(async () => {
    setAppsLoading(true);
    setAppsError(undefined);
    try {
      const [nextApps, , nextPersistence] = await Promise.all([
        loadApps(),
        loadAttention(),
        loadPersistence(),
        loadWebsites(),
      ]);
      if (nextPersistence === 'not-persisted' || nextApps.length === 0) {
        await checkHasData();
      } else {
        setHasData(true);
        hasDataRef.current = true;
      }
      setInitialLoaded(true);
    } catch (err) {
      setAppsError(errorMessage(err, 'Could not load Sandook data.'));
    } finally {
      setAppsLoading(false);
    }
  }, [checkHasData, loadApps, loadAttention, loadPersistence, loadWebsites]);

  const flushTopics = useCallback(async () => {
    const topics = dirtyTopics.current;
    dirtyTopics.current = new Set();
    if (topics.size === 0) return;

    const tasks: Promise<unknown>[] = [];
    let appsPromise: Promise<AppInfo[]> | undefined;
    if (topics.has('apps')) {
      appsPromise = loadApps();
      tasks.push(appsPromise);
    }
    if (topics.has('apps') || topics.has('records')) tasks.push(loadAttention());
    if (topics.has('websites')) tasks.push(loadWebsites());
    if (topics.has('storage')) tasks.push(loadPersistence());
    if (
      (topics.has('records') || topics.has('files') || topics.has('storage')) &&
      persistenceRef.current === 'not-persisted' &&
      !hasDataRef.current
    ) {
      tasks.push(checkHasData());
    }

    try {
      await Promise.all(tasks);
      if (appsPromise) {
        const nextApps = await appsPromise;
        if (nextApps.length === 0) await checkHasData();
        setInitialLoaded(true);
      }
    } catch (err) {
      if (topics.has('apps')) {
        setAppsError(errorMessage(err, 'Could not load Sandook data.'));
      }
    }
  }, [checkHasData, loadApps, loadAttention, loadPersistence, loadWebsites]);

  const scheduleTopic = useCallback(
    (topic: CoreTopic) => {
      dirtyTopics.current.add(topic);
      if (flushTimer.current !== undefined) return;
      flushTimer.current = window.setTimeout(() => {
        flushTimer.current = undefined;
        void flushTopics();
      }, WATCH_COALESCE_MS);
    },
    [flushTopics],
  );

  useEffect(() => {
    void loadInitial();
    const stop = core.watch(scheduleTopic);
    return () => {
      stop();
      if (flushTimer.current !== undefined) {
        window.clearTimeout(flushTimer.current);
        flushTimer.current = undefined;
      }
    };
  }, [core, loadInitial, scheduleTopic]);

  const handleDataChanged = useCallback(() => {
    void Promise.all([loadApps(), loadAttention(), loadPersistence()]).catch(() => {
      // Errors surface in the active view.
    });
  }, [loadApps, loadAttention, loadPersistence]);

  const attentionCount = conflicts.length + held.length;

  useEffect(() => {
    if (initialLoaded && route.view === 'attention' && attentionCount === 0) {
      router.navigate({ view: 'launcher' }, { replace: true });
    }
  }, [attentionCount, initialLoaded, route.view, router]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => {
          if (open) {
            clearPendingQuery();
            if (paletteFailed) {
              setPaletteFailed(false);
              setPaletteLoaded(false);
              retryPalette();
            }
            return false;
          }
          setPaletteFailed(false);
          setPaletteLoaded(true);
          return true;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearPendingQuery, paletteFailed, retryPalette]);

  useEffect(() => {
    if (!paletteOpen || paletteReady || paletteFailed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setPaletteOpen(false);
        clearPendingQuery();
        return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        pendingQueryRef.current = pendingQueryRef.current.slice(0, -1);
        setPendingQuery(pendingQueryRef.current);
        return;
      }
      if (event.key.length === 1) {
        event.preventDefault();
        pendingQueryRef.current += event.key;
        setPendingQuery(pendingQueryRef.current);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, paletteReady, paletteFailed, clearPendingQuery]);

  const runDroppedAction = useCallback(
    async (choice: ActionChoice) => {
      if (!dropped) return;
      const files = dropped.files;
      setDropDialogOpen(false);
      setDropped(undefined);
      const runOptions = hooksController.startActionRun(choice.appName, choice.action.title);
      try {
        const items = await Promise.all(
          files.map(async (file) => {
            const info = await core.files.add(file);
            return {
              kind: 'file' as const,
              mime: info.mime || file.type || 'application/octet-stream',
              fileId: info.id,
            };
          }),
        );
        await core.actions.run(choice, items, runOptions);
        runOptions.onSettled();
        scheduleTopic('records');
      } catch (err) {
        runOptions.onSettled(
          err instanceof SdkError
            ? err
            : new SdkError('internal', errorMessage(err, 'Action failed.')),
        );
      }
    },
    [core, dropped, hooksController, scheduleTopic],
  );

  const inspectDroppedFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const mimes = files.map((file) => file.type || 'application/octet-stream');
      const nextDropped: DroppedFileSet = {
        id: `drop-${++dropSeq.current}`,
        files,
        mimes,
      };
      setDropped(nextDropped);
      setDropDialogOpen(true);
      setDropLoading(true);
      setDropError(undefined);
      try {
        const choices = await core.actions.matching(mimes);
        setDropChoices(choices);
      } catch (err) {
        setDropChoices([]);
        setDropError(errorMessage(err, 'Could not find matching actions.'));
      } finally {
        setDropLoading(false);
      }
    },
    [core],
  );

  useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current += 1;
      setDraggingFiles(true);
    };

    const onDragOver = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };

    const onDragLeave = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDraggingFiles(false);
    };

    const onDrop = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDraggingFiles(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      void inspectDroppedFiles(files);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [inspectDroppedFiles]);

  const handleRequestPersistence = async () => {
    setPersistBusy(true);
    setPersistError(undefined);
    try {
      const next = await core.storage.requestPersistence();
      setPersistence(next);
      setPersistRefused(next === 'not-persisted');
      persistenceRef.current = next;
    } catch (err) {
      setPersistError(errorMessage(err, 'Could not request persistent storage.'));
    } finally {
      setPersistBusy(false);
    }
  };

  const showPersistenceBanner =
    (hasData || websites.length > 0) &&
    persistence === 'not-persisted' &&
    !persistDismissed &&
    !appsError;

  const navigate = useCallback((next: ShellRoute) => router.navigate(next), [router]);

  const activeApp =
    route.view === 'app' ? apps.find((entry) => entry.key === route.appKey) : undefined;

  return (
    <>
      <ShellLayout
        apps={tiles}
        pinned={personal.pinned}
        paint={personal.paint}
        shortcutLabel={shortcutLabel}
        route={route}
        attentionCount={attentionCount}
        sidebar={sidebar}
        onNavigate={navigate}
        onOpenPalette={openPalette}
        banner={
          showPersistenceBanner ? (
            <PersistenceBanner
              busy={persistBusy}
              refused={persistRefused}
              onBackup={() => {
                setPersistDismissed(true);
                navigate({ view: 'settings', tab: 'backup' });
              }}
              error={persistError}
              onRequest={() => void handleRequestPersistence()}
              onDismiss={() => setPersistDismissed(true)}
            />
          ) : undefined
        }
      >
        {route.view === 'launcher' ? (
          <LauncherView
            apps={tiles}
            loading={appsLoading}
            error={appsError}
            hasData={hasData || websites.length > 0}
            name={personal.name}
            pinned={personal.pinned}
            shortcutLabel={shortcutLabel}
            onRetry={() => void loadInitial()}
            onNavigate={navigate}
            onOpenPalette={openPalette}
            onOpenFiles={(files) => void inspectDroppedFiles(files)}
            onTogglePin={personalController.togglePin}
          />
        ) : route.view === 'settings' ? (
          <LazySlot
            message="Could not load Settings."
            variant="inline"
            resetKey={route.view}
            fallback={<p className="mx-auto max-w-3xl text-sm text-muted-foreground">Loading...</p>}
            onRetry={retrySettings}
            onDismiss={() => {
              retrySettings();
              navigate({ view: 'launcher' });
            }}
          >
            <SettingsView
              core={core}
              apps={apps}
              websites={websites}
              tab={route.tab}
              themePreference={themePref}
              personal={personal}
              onChangePersonal={personalController.update}
              onChangeTab={(tab) => navigate({ view: 'settings', tab })}
              onChangeTheme={(pref) => theme.setPreference(pref)}
              onDataChanged={handleDataChanged}
            />
          </LazySlot>
        ) : route.view === 'attention' ? (
          <LazySlot
            message="Could not load Needs attention."
            variant="inline"
            resetKey={route.view}
            fallback={<p className="mx-auto max-w-3xl text-sm text-muted-foreground">Loading...</p>}
            onRetry={retryAttention}
            onDismiss={() => {
              retryAttention();
              navigate({ view: 'launcher' });
            }}
          >
            <AttentionView conflicts={conflicts} held={held} onNavigate={navigate} />
          </LazySlot>
        ) : (
          <AppHost core={core} app={activeApp} onBack={() => navigate({ view: 'launcher' })} />
        )}
      </ShellLayout>

      {paletteLoaded ? (
        <LazySlot
          message="Could not load search."
          variant="overlay"
          onRetry={handlePaletteRetry}
          onDismiss={() => handlePaletteOpenChange(false)}
          onError={handlePaletteError}
          fallback={
            paletteOpen ? (
              <div
                aria-busy="true"
                className="fixed inset-0 z-50 bg-overlay"
                onClick={() => handlePaletteOpenChange(false)}
              >
                <div
                  className="mx-auto mt-[14vh] w-[calc(100%-2rem)] max-w-xl rounded-md border border-border-strong bg-card px-4 py-3 text-sm text-muted-foreground"
                  onClick={(event) => event.stopPropagation()}
                >
                  {pendingQuery || 'Loading search...'}
                </div>
              </div>
            ) : null
          }
        >
          <CommandPalette
            open={paletteOpen}
            core={core}
            apps={tiles}
            dropped={dropped}
            initialQuery={pendingQuery}
            onTakePendingQuery={takePendingQuery}
            onOpenChange={handlePaletteOpenChange}
            onNavigate={navigate}
            onRunDroppedAction={(choice) => void runDroppedAction(choice)}
          />
        </LazySlot>
      ) : null}

      <DropOverlay active={draggingFiles} />

      {dropDialogOpen && dropped ? (
        <LazySlot
          message="Could not load this dialog."
          variant="overlay"
          resetKey={dropped.id}
          fallback={null}
          onRetry={retryDropDialog}
          onDismiss={() => {
            retryDropDialog();
            setDropDialogOpen(false);
          }}
        >
          <DroppedFilesDialog
            dropped={dropped}
            choices={dropChoices}
            loading={dropLoading}
            error={dropError}
            onRun={(choice) => void runDroppedAction(choice)}
            onClose={() => setDropDialogOpen(false)}
          />
        </LazySlot>
      ) : null}

      <HooksDialogs core={core} apps={apps} controller={hooksController} />
    </>
  );
}
