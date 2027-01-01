import { Button } from '@sandook/ui';
import { PERSISTENCE_REFUSED } from '../format';

export function PersistenceBanner({
  busy,
  refused,
  error,
  onRequest,
  onBackup,
  onDismiss,
}: {
  busy: boolean;
  /** The browser was asked and said no. */
  refused: boolean;
  error: string | undefined;
  onRequest: () => void;
  onBackup: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-3 shrink-0 bg-warning-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6"
    >
      <div className="flex flex-col gap-0.5 text-foreground">
        <p>
          {refused
            ? PERSISTENCE_REFUSED
            : 'This browser might delete your Sandook data when disk space is low.'}
        </p>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {refused ? (
          <Button onClick={onBackup}>Make a backup</Button>
        ) : (
          <Button onClick={onRequest} disabled={busy}>
            {busy ? 'Requesting...' : 'Ask the browser to keep my data'}
          </Button>
        )}
        <Button variant="ghost" onClick={onDismiss} disabled={busy}>
          Not now
        </Button>
      </div>
    </div>
  );
}
