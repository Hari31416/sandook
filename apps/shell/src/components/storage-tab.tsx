import type { Core, Persistence, StorageUsage, StoredFile } from '@sandook/core';
import { Badge, Button, Progress } from '@sandook/ui';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, formatBytes, formatMimeLabel, plural, PERSISTENCE_REFUSED } from '../format';
import { useSyncs } from '../use-sync';
import { ChoiceList } from './choice-list';
import { ConfirmDialog } from './confirm-dialog';

type PendingConfirm =
  | {
      kind: 'clearApp';
      app: string;
      name: string;
      installed: boolean;
      records: number;
      fileCount: number;
    }
  | {
      kind: 'deleteFiles';
      ids: string[];
      label: string;
      bytes: number;
    };

export function StorageTab({
  core,
  onDataChanged,
  onShowModels,
  onInstall,
}: {
  core: Core;
  onDataChanged: () => void;
  onShowModels: () => void;
  onInstall: (url: string) => void;
}) {
  const [usage, setUsage] = useState<StorageUsage | undefined>(undefined);
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [unused, setUnused] = useState<StoredFile[]>([]);
  const [persistence, setPersistence] = useState<Persistence | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [persistBusy, setPersistBusy] = useState(false);
  const [persistError, setPersistError] = useState<string | undefined>(undefined);
  const [confirm, setConfirm] = useState<PendingConfirm | undefined>(undefined);
  const [everywhere, setEverywhere] = useState(false);
  const syncs = useSyncs(core, confirm?.kind === 'clearApp' ? confirm.app : undefined);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | undefined>(undefined);
  const timerRef = useRef<number | undefined>(undefined);

  const load = useCallback(
    async (background = false) => {
      if (!background) setLoading(true);
      setError(undefined);
      try {
        const [nextUsage, nextFiles, nextUnused, nextPersistence] = await Promise.all([
          core.storage.usage(),
          core.files.list(),
          core.files.unused(),
          core.storage.persistence(),
        ]);
        setUsage(nextUsage);
        setFiles(nextFiles);
        setUnused(nextUnused);
        setPersistence(nextPersistence);
      } catch (err) {
        setError(errorMessage(err, 'Could not load storage details.'));
      } finally {
        if (!background) setLoading(false);
      }
    },
    [core],
  );

  useEffect(() => {
    void load(false);
    const stop = core.watch((topic) => {
      if (topic !== 'storage' && topic !== 'files' && topic !== 'records' && topic !== 'apps') {
        return;
      }
      if (timerRef.current !== undefined) return;
      timerRef.current = window.setTimeout(() => {
        timerRef.current = undefined;
        void load(true);
      }, 50);
    });
    return () => {
      stop();
      if (timerRef.current !== undefined) {
        window.clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
    };
  }, [core, load]);

  const fileCountForApp = (appKey: string) =>
    files.filter((file) => file.apps.includes(appKey)).length;

  const [persistRefused, setPersistRefused] = useState(false);
  const requestPersist = async () => {
    setPersistBusy(true);
    setPersistError(undefined);
    try {
      const next = await core.storage.requestPersistence();
      setPersistence(next);
      setPersistRefused(next === 'not-persisted');
      onDataChanged();
    } catch (err) {
      setPersistError(errorMessage(err, 'Could not request persistent storage.'));
    } finally {
      setPersistBusy(false);
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    setConfirmError(undefined);
    try {
      if (confirm.kind === 'clearApp') {
        await core.apps.clearData(confirm.app, { everywhere: syncs && everywhere });
      } else {
        await core.files.deleteUnused(confirm.ids);
      }
      setConfirm(undefined);
      await load(true);
      onDataChanged();
    } catch (err) {
      setConfirmError(errorMessage(err, 'Could not delete data.'));
    } finally {
      setConfirmBusy(false);
    }
  };

  if (loading && !usage) {
    return <p className="text-sm text-muted-foreground">Loading storage usage...</p>;
  }

  if (error) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-md border border-destructive/40 bg-destructive-soft p-4 text-sm text-destructive"
      >
        <p>{error}</p>
        <div>
          <Button variant="outline" onClick={() => void load(false)}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const usedBytes = usage?.usedBytes ?? 0;
  const quotaBytes = usage?.quotaBytes ?? 0;
  const availableBytes = Math.max(0, quotaBytes - usedBytes);
  const totalUnusedBytes = unused.reduce((sum, file) => sum + file.size, 0);

  return (
    <div className="flex flex-col gap-5">
      <section
        className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
        aria-labelledby="storage-overview-heading"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="storage-overview-heading" className="text-lg font-semibold text-foreground">
            Space used
          </h2>
          <p className="text-sm font-medium text-muted-foreground tabular-nums">
            {formatBytes(usedBytes)} used · {formatBytes(availableBytes)} available
          </p>
        </div>
        <Progress
          value={usedBytes}
          max={quotaBytes > 0 ? quotaBytes : 1}
          aria-label="Storage used"
        />
        {usage?.modelBytes ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <p className="text-sm text-muted-foreground tabular-nums">
              Models for reading text use {formatBytes(usage.modelBytes)} of this.
            </p>
            <Button variant="outline" onClick={onShowModels}>
              Manage models
            </Button>
          </div>
        ) : null}
      </section>

      <section
        className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
        aria-labelledby="persistence-heading"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="persistence-heading" className="text-lg font-semibold text-foreground">
              Browser persistence
            </h2>
            <p className="max-w-xl text-sm text-muted-foreground">
              {persistence === 'persisted'
                ? 'The browser will not clear your Sandook data on its own, even when disk space is low.'
                : persistence === 'not-persisted'
                  ? 'The browser might delete your Sandook data when disk space is low, so please export a backup regularly.'
                  : 'This browser does not say if it will keep your data, so please export a backup regularly.'}
            </p>
          </div>
          {persistence === 'not-persisted' ? (
            <Button variant="outline" onClick={() => void requestPersist()} disabled={persistBusy}>
              {persistBusy ? 'Requesting...' : 'Ask the browser to keep my data'}
            </Button>
          ) : null}
        </div>
        {persistRefused && persistence === 'not-persisted' ? (
          <p role="status" className="text-sm text-warning">
            {PERSISTENCE_REFUSED}
          </p>
        ) : null}
        {persistError ? (
          <p role="alert" className="text-sm text-destructive">
            {persistError}
          </p>
        ) : null}
      </section>

      <section
        className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
        aria-labelledby="per-app-storage-heading"
      >
        <div>
          <h2 id="per-app-storage-heading" className="text-lg font-semibold text-foreground">
            Data by app
          </h2>
          <p className="text-sm text-muted-foreground">
            Clearing an app deletes its records and removes its access to files. Files that no other
            app uses will appear under Unused files below.
          </p>
        </div>

        {!usage || usage.apps.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">No app data stored yet.</p>
        ) : (
          <ul className="flex flex-col">
            {usage.apps.map((entry) => {
              const fileCount = fileCountForApp(entry.app);
              const parts: string[] = [];
              if (entry.records > 0 || fileCount === 0) {
                parts.push(
                  entry.records > 0
                    ? `${plural(entry.records, 'record')} (${formatBytes(entry.recordBytes)})`
                    : 'No records',
                );
              }
              if (fileCount > 0) {
                parts.push(`${plural(fileCount, 'file')} (${formatBytes(entry.fileBytes)})`);
              }
              return (
                <li
                  key={entry.app}
                  className="flex flex-col gap-2 border-t border-border py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-semibold text-foreground">{entry.name}</span>
                      {!entry.installed ? <Badge variant="neutral">Not installed</Badge> : null}
                    </div>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {parts.join(' · ')}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!entry.installed && URL.canParse(entry.app) ? (
                      <Button variant="outline" onClick={() => onInstall(entry.app)}>
                        Install
                      </Button>
                    ) : null}
                    <Button
                      variant="quiet-destructive"
                      disabled={entry.records === 0 && fileCount === 0}
                      onClick={() => {
                        setConfirmError(undefined);
                        setEverywhere(false);
                        setConfirm({
                          kind: 'clearApp',
                          app: entry.app,
                          name: entry.name,
                          installed: entry.installed,
                          records: entry.records,
                          fileCount,
                        });
                      }}
                    >
                      Clear data
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
        aria-labelledby="unused-files-heading"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="unused-files-heading" className="text-lg font-semibold text-foreground">
              Unused files
            </h2>
            <p className="text-sm text-muted-foreground">
              No app uses these files, so you can delete them to free up space.
            </p>
          </div>
          {unused.length > 1 ? (
            <Button
              variant="quiet-destructive"
              onClick={() => {
                setConfirmError(undefined);
                setConfirm({
                  kind: 'deleteFiles',
                  ids: unused.map((f) => f.id),
                  label: plural(unused.length, 'unused file'),
                  bytes: totalUnusedBytes,
                });
              }}
            >
              Delete all unused ({formatBytes(totalUnusedBytes)})
            </Button>
          ) : null}
        </div>

        {unused.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">No unused files.</p>
        ) : (
          <ul className="flex flex-col">
            {unused.map((file) => (
              <li
                key={file.id}
                className="flex flex-col gap-2 border-t border-border py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold text-foreground">{file.name}</span>
                    {!file.here ? <Badge variant="warning">Not on this device</Badge> : null}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {formatMimeLabel(file.mime)} · {formatBytes(file.size)}
                  </p>
                </div>
                <Button
                  variant="quiet-destructive"
                  className="self-start sm:self-auto"
                  onClick={() => {
                    setConfirmError(undefined);
                    setConfirm({
                      kind: 'deleteFiles',
                      ids: [file.id],
                      label: file.name,
                      bytes: file.size,
                    });
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={
          confirm?.kind === 'clearApp'
            ? `Clear data for ${confirm.name}`
            : `Delete ${confirm?.label ?? 'files'}`
        }
        description={
          confirm?.kind === 'clearApp'
            ? `Deletes ${plural(confirm.records, 'record')} and ${
                confirm.installed ? 'its ' : ''
              }access to ${plural(confirm.fileCount, 'file')}.${
                confirm.installed ? ' The app stays installed.' : ' The app is not installed.'
              }`
            : confirm
              ? `Erases ${confirm.label} (${formatBytes(confirm.bytes)}) from this device. No app uses ${
                  confirm.ids.length === 1 ? 'it' : 'them'
                }.`
              : ''
        }
        confirmLabel={confirm?.kind === 'clearApp' ? 'Clear data' : 'Delete'}
        destructive
        busy={confirmBusy}
        error={confirmError}
        onConfirm={() => void runConfirm()}
        onClose={() => {
          setConfirm(undefined);
          setConfirmError(undefined);
        }}
      >
        {syncs ? (
          <ChoiceList
            legend="Where to clear it"
            value={everywhere ? 'everywhere' : 'here'}
            onChange={(value) => setEverywhere(value === 'everywhere')}
            choices={[
              {
                value: 'here',
                label: 'On this device',
                hint: 'The app will also stop syncing on this device. You can sync it again from Sync settings, and the data will come back.',
              },
              {
                value: 'everywhere',
                label: 'On every device',
                hint: 'Your other devices will also delete this data the next time they sync.',
              },
            ]}
          />
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
