import type { AppInfo } from '@sandook/core';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@sandook/ui';
import { plural } from '../format';

export function PluginRemoveDialog({
  target,
  records,
  fileCount,
  busy,
  error,
  syncs,
  onRemove,
  onClose,
}: {
  target: AppInfo | undefined;
  records: number;
  fileCount: number;
  busy: boolean;
  error: string | undefined;
  /** Other devices have this data too. */
  syncs: boolean;
  onRemove: (deleteData: boolean, everywhere: boolean) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Remove {target?.manifest.name}</DialogTitle>
          <DialogDescription>
            {target
              ? `Choose whether to keep or delete its ${plural(
                  records,
                  'record',
                )} and access to ${plural(fileCount, 'file')}.`
              : ''}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter className="sm:flex-col sm:items-stretch">
          <Button variant="outline" disabled={busy} onClick={() => onRemove(false, false)}>
            Remove and keep data
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => onRemove(true, false)}>
            {syncs ? 'Remove and delete data on this device' : 'Remove and delete data'}
          </Button>
          {syncs ? (
            <Button variant="destructive" disabled={busy} onClick={() => onRemove(true, true)}>
              Remove and delete data on every device
            </Button>
          ) : null}
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
