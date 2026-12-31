import type { ActionChoice } from '@sandook/core';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@sandook/ui';
import { FileUp } from 'lucide-react';
import { formatBytes, formatMimeLabel, plural } from '../format';
import type { DroppedFileSet } from '../types';

export function DropOverlay({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-overlay p-6"
    >
      <div className="flex max-w-sm flex-col items-center gap-2 rounded-md border-2 border-dashed border-primary bg-card px-8 py-7 text-center">
        <FileUp className="h-7 w-7 text-primary" />
        <p className="text-lg font-semibold text-foreground">Drop to choose an action</p>
        <p className="text-sm text-muted-foreground">
          Sandook will offer apps that accept these files.
        </p>
      </div>
    </div>
  );
}

export function DroppedFilesDialog({
  dropped,
  choices,
  loading,
  error,
  onRun,
  onClose,
}: {
  dropped: DroppedFileSet | undefined;
  choices: ActionChoice[];
  loading: boolean;
  error: string | undefined;
  onRun: (choice: ActionChoice) => void;
  onClose: () => void;
}) {
  if (!dropped) return null;

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose an action</DialogTitle>
          <DialogDescription>
            {plural(dropped.files.length, 'file')} dropped. Choosing an app gives it access.
          </DialogDescription>
        </DialogHeader>

        <ul className="divide-y divide-border rounded-md border border-border bg-muted/60 text-sm">
          {dropped.files.map((file, index) => (
            <li
              key={`${file.name}-${file.size}-${index}`}
              className="flex items-center justify-between gap-3 px-3 py-2"
            >
              <span className="truncate font-medium text-foreground">{file.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {formatMimeLabel(file.type || 'application/octet-stream')} ·{' '}
                {formatBytes(file.size)}
              </span>
            </li>
          ))}
        </ul>

        {loading ? (
          <p className="py-2 text-sm text-muted-foreground">Finding matching actions...</p>
        ) : error ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        ) : choices.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            No installed app accepts all of these files.
          </p>
        ) : (
          <ul className="flex flex-col gap-px border border-border bg-border">
            {choices.map((choice) => (
              <li key={`${choice.app}::${choice.action.id}`}>
                <button
                  type="button"
                  onClick={() => onRun(choice)}
                  className="flex w-full items-center justify-between gap-3 bg-card px-3.5 py-3 text-left transition-colors hover:bg-primary-soft cursor-pointer [@media(pointer:coarse)]:min-h-11"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">
                      {choice.action.title}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{choice.appName}</div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
