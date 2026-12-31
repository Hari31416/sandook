import { FileUp } from 'lucide-react';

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
