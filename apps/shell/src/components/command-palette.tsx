import type { ActionChoice, AppInfo, Core } from '@sandook/core';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@sandook/ui';
import { lazy, Suspense } from 'react';
import type { DroppedFileSet, ShellRoute } from '../types';

const CommandPaletteBody = lazy(async () => {
  const mod = await import('./command-palette-body');
  return { default: mod.CommandPaletteBody };
});

export function CommandPalette({
  open,
  core,
  apps,
  dropped,
  onOpenChange,
  onNavigate,
  onRunDroppedAction,
}: {
  open: boolean;
  core: Core;
  apps: AppInfo[];
  dropped: DroppedFileSet | undefined;
  onOpenChange: (open: boolean) => void;
  onNavigate: (route: ShellRoute) => void;
  onRunDroppedAction: (choice: ActionChoice) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showClose={false}
        className="left-1/2 top-[14vh] max-w-xl -translate-x-1/2 translate-y-0 gap-0 overflow-hidden p-0 sm:p-0"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Open apps, search records across apps, or run an action for a dropped file.
        </DialogDescription>
        {open ? (
          <Suspense
            fallback={<p className="px-4 py-6 text-sm text-muted-foreground">Loading search...</p>}
          >
            <CommandPaletteBody
              core={core}
              apps={apps}
              dropped={dropped}
              onClose={() => onOpenChange(false)}
              onNavigate={onNavigate}
              onRunDroppedAction={onRunDroppedAction}
            />
          </Suspense>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
