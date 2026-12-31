import type { ActionChoice, AppKey, Core } from '@sandook/core';
import type { Item } from '@sandook/sdk';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@sandook/ui';
import { useEffect, useState } from 'react';
import { formatMimeLabel, plural } from '../format';

export function ChooseActionDialog({
  from,
  items,
  choices,
  core,
  fromName,
  onCancel,
  onChoose,
}: {
  from: AppKey;
  items: Item[];
  choices: ActionChoice[];
  core: Core;
  fromName: string;
  onCancel: () => void;
  onChoose: (choice: ActionChoice) => void;
}) {
  const [fileNames, setFileNames] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    let active = true;
    const hasFile = items.some((item) => item.kind === 'file');
    if (!hasFile) return;
    core.files
      .list()
      .then((list) => {
        if (!active) return;
        const map = new Map<string, string>();
        for (const file of list) map.set(file.id, file.name);
        setFileNames(map);
      })
      .catch(() => {
        // Keep fallback labels if listing files fails.
      });
    return () => {
      active = false;
    };
  }, [core, from, items]);

  const hasFile = items.some((item) => item.kind === 'file');

  return (
    <Dialog open onOpenChange={(open) => (!open ? onCancel() : undefined)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Send to</DialogTitle>
          <DialogDescription>
            {fromName} wants to send {plural(items.length, 'item')}.
            {hasFile ? ' Choosing an app gives it access to the file.' : ''}
          </DialogDescription>
        </DialogHeader>

        <ul className="divide-y divide-border rounded-md border border-border bg-muted/60 text-sm">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="truncate text-foreground">
                {item.kind === 'file'
                  ? (fileNames.get(item.fileId) ?? item.fileId)
                  : item.text.slice(0, 80) || '(empty text)'}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatMimeLabel(item.mime)}
              </span>
            </li>
          ))}
        </ul>

        {choices.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            No installed app accepts all of these items.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {choices.map((choice) => (
              <li key={`${choice.app}::${choice.action.id}`}>
                <button
                  type="button"
                  onClick={() => onChoose(choice)}
                  className="flex w-full items-center justify-between gap-3 rounded-md border border-border bg-card px-4 py-3 text-left transition-[border-color,background-color,box-shadow] hover:border-primary/40 hover:bg-primary-soft/65 cursor-pointer [@media(pointer:coarse)]:min-h-11"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-foreground">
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
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
