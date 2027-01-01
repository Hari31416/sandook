import type { Conflict, HeldRecord } from '@sandook/core';
import { Badge, Button } from '@sandook/ui';
import { formatDateTime, plural, shortDeviceId } from '../format';
import type { ShellRoute } from '../types';

export function AttentionView({
  conflicts,
  held,
  onNavigate,
}: {
  conflicts: Conflict[];
  held: HeldRecord[];
  onNavigate: (route: ShellRoute) => void;
}) {
  if (conflicts.length === 0 && held.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <h1 className="font-display text-4xl text-foreground">Needs attention</h1>
        <div className="flex flex-col items-start gap-4 rounded-lg border border-border bg-card p-6">
          <p className="text-sm text-muted-foreground">There is nothing to review right now.</p>
          <Button variant="outline" onClick={() => onNavigate({ view: 'launcher' })}>
            Back to apps
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-7">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-4xl text-foreground">Needs attention</h1>
        <p className="text-sm text-muted-foreground">
          Sandook could not apply these changes on its own, so please review them.
        </p>
      </header>

      {conflicts.length > 0 ? (
        <section
          className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
          aria-labelledby="conflicts-heading"
        >
          <h2 id="conflicts-heading" className="text-lg font-semibold text-foreground">
            Conflicts
          </h2>
          <ul className="flex flex-col">
            {conflicts.map((item) => (
              <li
                key={`${item.app}:${item.collection}:${item.id}`}
                className="flex flex-col gap-3 border-t border-border py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold text-foreground">
                      {item.title || item.appName}
                    </span>
                    <Badge variant="warning">{plural(item.versions, 'version')}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">{item.appName}</p>
                </div>
                {item.route ? (
                  <Button
                    variant="outline"
                    onClick={() =>
                      onNavigate({ view: 'app', appKey: item.app, path: item.route ?? '/' })
                    }
                  >
                    Open record
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {held.length > 0 ? (
        <section
          className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
          aria-labelledby="held-heading"
        >
          <h2 id="held-heading" className="text-lg font-semibold text-foreground">
            Held records
          </h2>
          <ul className="flex flex-col">
            {held.map((item) => (
              <li
                key={`${item.app}:${item.collection}:${item.id}:${item.reason.kind}`}
                className="flex flex-col gap-1.5 border-t border-border py-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground">{item.appName}</span>
                  <Badge variant="neutral">
                    {item.reason.kind === 'clock-ahead'
                      ? 'Clock ahead'
                      : item.reason.kind === 'newer-version'
                        ? 'Newer schema'
                        : 'Validation failed'}
                  </Badge>
                </div>
                {item.reason.kind === 'clock-ahead' ? (
                  <p className="text-sm text-muted-foreground">
                    {item.reason.deviceName ?? (
                      <>
                        Device{' '}
                        <span className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                          {shortDeviceId(item.reason.deviceId)}
                        </span>
                      </>
                    )}{' '}
                    has a clock that is more than 5 minutes ahead, so this change will be applied on{' '}
                    {formatDateTime(item.reason.appliesAt)}.
                  </p>
                ) : item.reason.kind === 'newer-version' ? (
                  <p className="text-sm text-muted-foreground">
                    This change was made with a newer version of {item.appName} (schema version{' '}
                    {item.reason.version}). Update the app to apply it.
                  </p>
                ) : (
                  <div className="flex flex-col gap-1">
                    <p className="font-mono text-xs text-muted-foreground">
                      {item.collection} · {item.id}
                    </p>
                    <ul className="list-disc pl-5 text-sm text-destructive">
                      {item.reason.problems.map((problem, idx) => (
                        <li key={idx}>{problem}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
