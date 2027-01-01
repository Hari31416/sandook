import type { ActionChoice, Core } from '@sandook/core';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@sandook/ui';
import type { DroppedFileSet, ShellRoute } from '../types';
import type { Tile } from '../websites';
import { CommandPaletteBody } from './command-palette-body';

export function CommandPalette({
  open,
  core,
  apps,
  dropped,
  initialQuery,
  onTakePendingQuery,
  onOpenChange,
  onNavigate,
  onRunDroppedAction,
}: {
  open: boolean;
  core: Core;
  apps: Tile[];
  dropped: DroppedFileSet | undefined;
  initialQuery?: string | undefined;
  onTakePendingQuery?: (() => string) | undefined;
  onOpenChange: (open: boolean) => void;
  onNavigate: (route: ShellRoute) => void;
  onRunDroppedAction: (choice: ActionChoice) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showClose={false}
        className="left-1/2 top-[14vh] max-w-xl -translate-x-1/2 translate-y-0 gap-0 overflow-hidden rounded-lg p-0 sm:p-0"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Open apps, search records across apps, or run an action for a dropped file.
        </DialogDescription>
        {open ? (
          <CommandPaletteBody
            core={core}
            apps={apps}
            dropped={dropped}
            initialQuery={initialQuery}
            onTakePendingQuery={onTakePendingQuery}
            onClose={() => onOpenChange(false)}
            onNavigate={onNavigate}
            onRunDroppedAction={onRunDroppedAction}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
