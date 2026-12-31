import type { Core, RestoreMode, RestorePreview } from '@sandook/core';
import { SdkError } from '@sandook/sdk';
import { Badge, Button, Input, Label } from '@sandook/ui';
import { Download, Upload } from 'lucide-react';
import { useId, useState } from 'react';
import { errorMessage, formatBytes, formatDateSlug, formatDateTime, plural } from '../format';
import { triggerBrowserDownload } from '../shell-hooks';

export function BackupTab({ core, onDataChanged }: { core: Core; onDataChanged: () => void }) {
  const exportPassId = useId();
  const exportConfirmId = useId();
  const restoreFileId = useId();
  const restorePassId = useId();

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
      setExportError('Choose a passphrase to encrypt this backup.');
      return;
    }
    if (exportPass !== exportConfirm) {
      setExportError('The two passphrases do not match.');
      return;
    }

    setExportBusy(true);
    try {
      const blob = await core.backup.export(exportPass);
      const filename = `sandook-backup-${formatDateSlug()}.sandook`;
      triggerBrowserDownload(filename, blob);
      setExportPass('');
      setExportConfirm('');
      setExportNotice(`Exported ${filename} (${formatBytes(blob.size)}).`);
    } catch (err) {
      setExportError(errorMessage(err, 'Could not export backup.'));
    } finally {
      setExportBusy(false);
    }
  };

  const handlePreview = async (event: React.FormEvent) => {
    event.preventDefault();
    setRestoreError(undefined);
    setRestoreNotice(undefined);

    if (!restoreFile) {
      setRestoreError('Choose a backup file to preview.');
      return;
    }
    if (!restorePass) {
      setRestoreError('Enter the passphrase for this backup.');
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
        setRestoreError('This backup file is damaged or not a valid Sandook backup.');
      } else {
        setRestoreError(errorMessage(err, 'Could not read this backup file.'));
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
        className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 shadow-[var(--sandook-shadow-sm)] sm:p-6"
        aria-labelledby="export-heading"
      >
        <div>
          <h2 id="export-heading" className="text-base font-bold text-foreground">
            Export backup
          </h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            Saves an encrypted copy of your records and files on this device. A lost passphrase
            cannot be recovered.
          </p>
        </div>

        <form
          onSubmit={(event) => void handleExport(event)}
          className="flex max-w-md flex-col gap-3.5"
        >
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
              {exportBusy ? 'Exporting...' : 'Export encrypted backup'}
            </Button>
          </div>
        </form>
      </section>

      <section
        className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 shadow-[var(--sandook-shadow-sm)] sm:p-6"
        aria-labelledby="restore-heading"
      >
        <div>
          <h2 id="restore-heading" className="text-base font-bold text-foreground">
            Restore backup
          </h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            Preview changes before applying a backup file. Nothing changes until you confirm.
          </p>
        </div>

        {!preview ? (
          <form
            onSubmit={(event) => void handlePreview(event)}
            className="flex max-w-md flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={restoreFileId}>Backup file</Label>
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

            <fieldset className="flex flex-col gap-2">
              <legend className="pb-1 text-sm font-medium text-foreground">Restore mode</legend>
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-sm ${
                  restoreMode === 'merge'
                    ? 'border-primary bg-primary-soft'
                    : 'border-border bg-card hover:border-border-strong'
                }`}
              >
                <input
                  type="radio"
                  name="restore-mode"
                  value="merge"
                  checked={restoreMode === 'merge'}
                  onChange={() => setRestoreMode('merge')}
                  className="mt-1 accent-[var(--sandook-accent)]"
                />
                <span>
                  <span className="block font-medium text-foreground">Merge (default)</span>
                  <span className="block text-xs text-muted-foreground">
                    Combines the backup with what is already on this device.
                  </span>
                </span>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-sm ${
                  restoreMode === 'replace'
                    ? 'border-destructive bg-destructive-soft'
                    : 'border-border bg-card hover:border-border-strong'
                }`}
              >
                <input
                  type="radio"
                  name="restore-mode"
                  value="replace"
                  checked={restoreMode === 'replace'}
                  onChange={() => setRestoreMode('replace')}
                  className="mt-1 accent-[var(--sandook-danger)]"
                />
                <span>
                  <span className="block font-medium text-foreground">Replace</span>
                  <span className="block text-xs text-muted-foreground">
                    Wipes this device first. A later sync brings back newer data from other devices.
                  </span>
                </span>
              </label>
            </fieldset>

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
                {previewBusy ? 'Reading backup...' : 'Preview restore'}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-4 rounded-md border border-border-strong bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-medium text-foreground">Restore preview</h3>
                <p className="text-xs text-muted-foreground">
                  Backup created {formatDateTime(preview.createdAt)}. Mode:{' '}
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
