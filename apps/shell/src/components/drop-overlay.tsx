import { FileUp } from 'lucide-react';

export function DropOverlay({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-overlay p-6 backdrop-blur-[3px]"
    >
      <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border-2 border-dashed border-primary bg-card px-9 py-8 text-center shadow-[var(--sandook-shadow-lg)]">
        <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-primary-soft text-primary">
          <FileUp className="h-7 w-7" />
        </div>
        <p className="text-xl font-bold text-foreground">Drop to choose an action</p>
        <p className="text-sm text-muted-foreground">
          Sandook will offer apps that accept these files.
        </p>
      </div>
    </div>
  );
}
