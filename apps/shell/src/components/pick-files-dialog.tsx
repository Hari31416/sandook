import type { Core, PickedFile, StoredFile } from '@sandook/core';
import { matchesMime } from '@sandook/sdk';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@sandook/ui';
import { Check, HardDrive, Upload } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { errorMessage, formatBytes, formatMimeLabel, plural } from '../format';

export function PickFilesDialog({
  id,
  accept,
  multiple,
  core,
  appName,
  onCancel,
  onPick,
}: {
  id: string;
  accept: string[] | undefined;
  multiple: boolean;
  core: Core;
  appName: string;
  onCancel: () => void;
  onPick: (files: PickedFile[]) => void;
}) {
  const inputId = useId();
  const [tab, setTab] = useState<'upload' | 'stored'>('upload');
  const [uploaded, setUploaded] = useState<File[]>([]);
  const [storedFiles, setStoredFiles] = useState<StoredFile[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(undefined);
    core.files
      .list()
      .then((list) => {
        if (!active) return;
        const filtered = accept?.length ? list.filter((f) => matchesMime(accept, f.mime)) : list;
        setStoredFiles(filtered);
      })
      .catch((err: unknown) => {
        if (active) setError(errorMessage(err, 'Could not load stored files.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [core, accept, id]);

  const toggleStored = (fileId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(multiple ? prev : []);
      if (prev.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const canConfirm = tab === 'upload' ? uploaded.length > 0 : selectedIds.size > 0;

  const confirm = () => {
    if (tab === 'upload') {
      onPick(uploaded.map((file) => ({ kind: 'upload', file })));
    } else {
      onPick([...selectedIds].map((fileId) => ({ kind: 'stored', fileId })));
    }
  };

  const acceptedLabels = accept?.length
    ? [...new Set(accept.map(formatMimeLabel))].join(', ')
    : undefined;

  return (
    <Dialog open onOpenChange={(open) => (!open ? onCancel() : undefined)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose {multiple ? 'files' : 'a file'}</DialogTitle>
          <DialogDescription>
            {appName} will gain access to the {multiple ? 'files' : 'file'} you select.
            {acceptedLabels ? ` Accepts ${acceptedLabels}.` : ''}
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v === 'stored' ? 'stored' : 'upload')}>
          <TabsList>
            <TabsTrigger value="upload">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Upload from device
            </TabsTrigger>
            <TabsTrigger value="stored">
              <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
              Stored files
            </TabsTrigger>
          </TabsList>

          <TabsContent value="upload" className="flex flex-col gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor={inputId}>Select {multiple ? 'one or more files' : 'a file'}</Label>
              <Input
                id={inputId}
                type="file"
                multiple={multiple}
                accept={accept?.join(',')}
                onChange={(event) => {
                  const list = event.target.files;
                  setUploaded(list ? Array.from(list) : []);
                }}
              />
            </div>
            {uploaded.length > 0 ? (
              <ul className="divide-y divide-border rounded-md border border-border bg-muted/50 text-sm">
                {uploaded.map((file, idx) => (
                  <li
                    key={`${file.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <span className="truncate font-medium">{file.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {formatBytes(file.size)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </TabsContent>

          <TabsContent value="stored" className="flex flex-col gap-2">
            {loading ? (
              <p className="py-4 text-sm text-muted-foreground">Loading stored files...</p>
            ) : error ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-sm text-destructive"
              >
                {error}
              </p>
            ) : storedFiles.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">
                No matching files are stored on this device.
              </p>
            ) : (
              <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
                {storedFiles.map((file) => {
                  const selected = selectedIds.has(file.id);
                  return (
                    <li key={file.id}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleStored(file.id)}
                        className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors cursor-pointer [@media(pointer:coarse)]:min-h-11 ${
                          selected ? 'bg-primary-soft' : 'bg-card hover:bg-muted/60'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border ${
                              selected
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border-strong bg-card'
                            }`}
                          >
                            {selected ? <Check className="h-3 w-3" /> : null}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-foreground">
                              {file.name}
                            </div>
                            <div className="truncate text-xs text-muted-foreground">
                              {formatMimeLabel(file.mime)}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {!file.here ? <Badge variant="warning">Not on this device</Badge> : null}
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatBytes(file.size)}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!canConfirm} onClick={confirm}>
            {tab === 'upload'
              ? `Use ${uploaded.length > 0 ? plural(uploaded.length, 'file') : 'selection'}`
              : `Choose ${selectedIds.size > 0 ? plural(selectedIds.size, 'file') : 'selection'}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
