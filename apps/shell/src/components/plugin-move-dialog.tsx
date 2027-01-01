import type { AppInfo } from '@sandook/core';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@sandook/ui';
import { useId } from 'react';

export function PluginMoveDialog({
  target,
  url,
  busy,
  error,
  onUrlChange,
  onSubmit,
  onClose,
}: {
  target: AppInfo | undefined;
  url: string;
  busy: boolean;
  error: string | undefined;
  onUrlChange: (url: string) => void;
  onSubmit: (event: React.FormEvent) => void;
  onClose: () => void;
}) {
  const moveUrlId = useId();
  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Move {target?.manifest.name}</DialogTitle>
          <DialogDescription>
            Enter the new manifest URL. You can review the move before its data is moved to the new
            URL.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={moveUrlId}>New manifest URL</Label>
            <Input
              id={moveUrlId}
              type="url"
              placeholder="https://example.com/plugin/manifest.json"
              value={url}
              onChange={(event) => onUrlChange(event.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Checking...' : 'Review move'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
