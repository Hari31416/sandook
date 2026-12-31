import { Button } from '@sandook/ui';

export function PersistenceBanner({
  busy,
  error,
  onRequest,
  onDismiss,
}: {
  busy: boolean;
  error: string | undefined;
  onRequest: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-3 border-b border-warning/25 bg-warning-soft px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6"
    >
      <div className="flex flex-col gap-0.5 text-foreground">
        <p>This browser may clear your stored data when disk space runs low.</p>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button variant="default" onClick={onRequest} disabled={busy}>
          {busy ? 'Requesting...' : 'Ask the browser to keep it'}
        </Button>
        <Button variant="ghost" onClick={onDismiss} disabled={busy}>
          Not now
        </Button>
      </div>
    </div>
  );
}
