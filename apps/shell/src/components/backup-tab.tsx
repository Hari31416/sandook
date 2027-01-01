import type { Core, RestoreMode, RestorePreview } from '@sandook/core';
import { SdkError } from '@sandook/sdk';
import { Badge, Button, Input, Label, Switch } from '@sandook/ui';
import { Download, Upload } from 'lucide-react';
import { useId, useState } from 'react';
import { errorMessage, formatBytes, formatDateSlug, formatDateTime, plural } from '../format';
import { triggerBrowserDownload } from '../shell-hooks';
import { ChoiceList } from './choice-list';

export function BackupTab({ core, onDataChanged }: { core: Core; onDataChanged: () => void }) {
  const exportPassId = useId();
  const exportConfirmId = useId();
  const restoreFileId = useId();
  const restorePassId = useId();

  const contentId = useId();

  const [exportKind, setExportKind] = useState<'backup' | 'sync'>('backup');
  const [withContent, setWithContent] = useState(true);
  const [exportPass, setExportPass] = useState('');
  const [exportConfirm, setExportConfirm] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | undefined>(undefined);
  const [exportNotice, setExportNotice] = useState<string | undefined>(undefined);

  const [restoreFile, setRestoreFile] = useState<File | undefined>(undefined);
  const [restorePass, setRestorePass] = useState('');
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('merge');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | undefined>(undefined);
  const [restoreNotice, setRestoreNotice] = useState<string | undefined>(undefined);
  const [preview, setPreview] = useState<RestorePreview | undefined>(undefined);

  const handleExport = async (event: React.FormEvent) => {
    event.preventDefault();
    setExportError(undefined);
    setExportNotice(undefined);

    if (!exportPass) {
      setExportError('Choose a passphrase to encrypt this file.');
      return;
    }
    if (exportPass !== exportConfirm) {
      setExportError('The two passphrases do not match.');
      return;
    }

    setExportBusy(true);
    try {
      const blob =
        exportKind === 'sync'
          ? await core.sync.exportFile(exportPass, { content: withContent })
          : await core.backup.export(exportPass);
      const filename = `sandook-${exportKind}-${formatDateSlug()}.sandook`;
      triggerBrowserDownload(filename, blob);
      setExportPass('');
      setExportConfirm('');
      setExportNotice(`Exported ${filename} (${formatBytes(blob.size)}).`);
    } catch (err) {
      setExportError(errorMessage(err, 'Could not export the file.'));
    } finally {
      setExportBusy(false);
    }
  };

  const handlePreview = async (event: React.FormEvent) => {
    event.preventDefault();
    setRestoreError(undefined);
    setRestoreNotice(undefined);

    if (!restoreFile) {
      setRestoreError('Choose a file to preview.');
      return;
    }
    if (!restorePass) {
      setRestoreError('Enter the passphrase for this file.');
      return;
    }

    setPreviewBusy(true);
    try {
      const next = await core.backup.preview(restoreFile, restorePass, restoreMode);
      setPreview(next);
    } catch (err) {
      if (err instanceof SdkError && err.code === 'denied') {
        setRestoreError('Wrong passphrase.');
      } else if (err instanceof SdkError && err.code === 'invalid') {
        setRestoreError('This file is damaged or not from Sandook.');
      } else if (err instanceof SdkError && err.code === 'unsupported') {
        setRestoreError('A sync file can only be merged. Choose Merge.');
      } else {
        setRestoreError(errorMessage(err, 'Could not read this file.'));
      }
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleDiscardPreview = async () => {
    if (!preview) return;
    const id = preview.id;
    setPreview(undefined);
    setRestoreError(undefined);
    try {
      await core.backup.discard(id);
    } catch {
      // Preview state is already cleared from the UI.
    }
  };

  const handleApplyRestore = async () => {
    if (!preview) return;
    setRestoreBusy(true);
    setRestoreError(undefined);
    try {
      await core.backup.restore(preview.id);
      const mode = preview.mode;
      setPreview(undefined);
      setRestoreFile(undefined);
      setRestorePass('');
      setRestoreNotice(
        mode === 'replace'
          ? 'Backup restored by replacing this device. A later sync brings back newer data from other devices.'
          : preview.kind === 'sync'
            ? 'Sync file merged into this device.'
            : 'Backup merged into this device.',
      );
      onDataChanged();
    } catch (err) {
      setRestoreError(errorMessage(err, 'Could not apply restore.'));
    } finally {
      setRestoreBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section
        className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 sm:p-6"
        aria-labelledby="export-heading"
      >
        <div>
          <h2 id="export-heading" className="text-lg font-semibold text-foreground">
            Export
          </h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            Saves an encrypted copy of your records and files. A lost passphrase cannot be
            recovered.
          </p>
        </div>

        <form
          onSubmit={(event) => void handleExport(event)}
          className="flex max-w-md flex-col gap-3.5"
        >
          <ChoiceList
            legend="What to export"
            value={exportKind}
            onChange={setExportKind}
            choices={[
              {
                value: 'backup',
                label: 'Backup',
                hint: 'Everything on this device, including plugins, to restore later.',
              },
              {
                value: 'sync',
                label: 'Sync file',
                hint: 'What your devices share, to merge on another one without a network. Carry one each way to bring both in step.',
              },
            ]}
          />
          {exportKind === 'sync' ? (
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={contentId}>Include the content of files</Label>
              <Switch id={contentId} checked={withContent} onCheckedChange={setWithContent} />
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={exportPassId}>Passphrase</Label>
            <Input
              id={exportPassId}
              type="password"
              autoComplete="new-password"
              value={exportPass}
              onChange={(event) => setExportPass(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={exportConfirmId}>Confirm passphrase</Label>
            <Input
              id={exportConfirmId}
              type="password"
              autoComplete="new-password"
              value={exportConfirm}
              onChange={(event) => setExportConfirm(event.target.value)}
            />
          </div>
          {exportError ? (
            <p role="alert" className="text-sm text-destructive">
              {exportError}
            </p>
          ) : null}
          {exportNotice ? (
            <p role="status" className="text-sm text-success">
              {exportNotice}
            </p>
          ) : null}
          <div>
            <Button type="submit" disabled={exportBusy}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {exportBusy
                ? 'Exporting...'
                : exportKind === 'sync'
                  ? 'Export encrypted sync file'
                  : 'Export encrypted backup'}
            </Button>
          </div>
        </form>
      </section>

      <section
        className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 sm:p-6"
        aria-labelledby="restore-heading"
      >
        <div>
          <h2 id="restore-heading" className="text-lg font-semibold text-foreground">
            Restore backup
          </h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            Reads a backup or a sync file and shows what it would change. Nothing changes until you
            confirm.
          </p>
        </div>

        {!preview ? (
          <form
            onSubmit={(event) => void handlePreview(event)}
            className="flex max-w-md flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={restoreFileId}>Backup or sync file</Label>
              <Input
                id={restoreFileId}
                type="file"
                accept=".sandook,application/octet-stream"
                onChange={(event) => setRestoreFile(event.target.files?.[0])}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={restorePassId}>Passphrase</Label>
              <Input
                id={restorePassId}
                type="password"
                autoComplete="current-password"
                value={restorePass}
                onChange={(event) => setRestorePass(event.target.value)}
              />
            </div>

            <ChoiceList
              legend="Restore mode"
              value={restoreMode}
              onChange={setRestoreMode}
              choices={[
                {
                  value: 'merge',
                  label: 'Merge (default)',
                  hint: 'Combines the file with what is already on this device.',
                },
                {
                  value: 'replace',
                  label: 'Replace',
                  hint: 'Wipes this device first. Only for backups. A later sync brings back newer data from other devices.',
                  destructive: true,
                },
              ]}
            />

            {restoreError ? (
              <p role="alert" className="text-sm text-destructive">
                {restoreError}
              </p>
            ) : null}
            {restoreNotice ? (
              <p role="status" className="text-sm text-success">
                {restoreNotice}
              </p>
            ) : null}

            <div>
              <Button type="submit" variant="outline" disabled={previewBusy}>
                <Upload className="h-4 w-4" aria-hidden="true" />
                {previewBusy ? 'Reading file...' : 'Preview restore'}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-4 rounded-md border border-border-strong bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-medium text-foreground">Restore preview</h3>
                <p className="text-xs text-muted-foreground">
                  {preview.kind === 'sync' ? 'Sync file' : 'Backup'} created{' '}
                  {formatDateTime(preview.createdAt)}. Mode:{' '}
                  {preview.mode === 'replace' ? 'Replace' : 'Merge'}.
                </p>
              </div>
              <Badge variant={preview.mode === 'replace' ? 'danger' : 'accent'}>
                {preview.mode === 'replace' ? 'Replace' : 'Merge'}
              </Badge>
            </div>

            {preview.mode === 'replace' ? (
              <p className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-sm text-destructive">
                Replace wipes this device before restoring. A later sync brings back newer data from
                other devices.
              </p>
            ) : null}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[440px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">App</th>
                    <th className="px-2 py-2 text-right font-medium">Added</th>
                    <th className="px-2 py-2 text-right font-medium">Changed</th>
                    <th className="px-2 py-2 text-right font-medium">Removed</th>
                    <th className="px-2 py-2 text-right font-medium">Conflicts</th>
                    <th className="pl-2 py-2 text-right font-medium">Held</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono text-xs tabular-nums">
                  {preview.apps.map((entry) => (
                    <tr key={entry.app}>
                      <td className="py-2.5 pr-3 font-sans text-sm text-foreground">
                        <span>{entry.name}</span>
                        {!entry.installed ? (
                          <Badge variant="neutral" className="ml-2">
                            Not installed
                          </Badge>
                        ) : null}
                      </td>
                      <td className="px-2 py-2.5 text-right">{entry.added}</td>
                      <td className="px-2 py-2.5 text-right">{entry.changed}</td>
                      <td className="px-2 py-2.5 text-right">{entry.removed}</td>
                      <td className="px-2 py-2.5 text-right">{entry.conflicts}</td>
                      <td className="pl-2 py-2.5 text-right">{entry.held}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="font-mono text-xs text-muted-foreground tabular-nums">
              Files to add: {plural(preview.files.added, 'file')} (
              {formatBytes(preview.files.bytes)}).
            </p>

            {restoreError ? (
              <p role="alert" className="text-sm text-destructive">
                {restoreError}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                variant={preview.mode === 'replace' ? 'destructive' : 'default'}
                disabled={restoreBusy}
                onClick={() => void handleApplyRestore()}
              >
                {restoreBusy
                  ? 'Restoring...'
                  : preview.mode === 'replace'
                    ? 'Replace and restore'
                    : preview.kind === 'sync'
                      ? 'Merge sync file'
                      : 'Merge backup'}
              </Button>
              <Button
                variant="outline"
                disabled={restoreBusy}
                onClick={() => void handleDiscardPreview()}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
