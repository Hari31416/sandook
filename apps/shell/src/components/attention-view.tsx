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
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Needs attention</h1>
        <div className="flex flex-col items-start gap-4 rounded-lg border border-border bg-card p-6 shadow-[var(--sandook-shadow-sm)]">
          <p className="text-sm text-muted-foreground">
            There are no conflicts or held records right now.
          </p>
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
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Needs attention</h1>
        <p className="text-sm text-muted-foreground">
          A quick check-in on edits or records that need your say.
        </p>
      </header>

      {conflicts.length > 0 ? (
        <section
          className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 shadow-[var(--sandook-shadow-sm)] sm:p-6"
          aria-labelledby="conflicts-heading"
        >
          <h2 id="conflicts-heading" className="text-base font-bold text-foreground">
            Conflicts
          </h2>
          <ul className="flex flex-col gap-2.5">
            {conflicts.map((item) => (
              <li
                key={`${item.app}:${item.collection}:${item.id}`}
                className="flex flex-col gap-3 rounded-md border border-border bg-background/70 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-bold text-foreground">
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
          className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 shadow-[var(--sandook-shadow-sm)] sm:p-6"
          aria-labelledby="held-heading"
        >
          <h2 id="held-heading" className="text-base font-bold text-foreground">
            Held records
          </h2>
          <ul className="flex flex-col gap-2.5">
            {held.map((item) => (
              <li
                key={`${item.app}:${item.collection}:${item.id}:${item.reason.kind}`}
                className="flex flex-col gap-1.5 rounded-md border border-border bg-background/70 p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-foreground">{item.appName}</span>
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
                    Device{' '}
                    <span className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                      {shortDeviceId(item.reason.deviceId)}
                    </span>{' '}
                    stamped this change more than 5 minutes ahead. It applies on{' '}
                    {formatDateTime(item.reason.appliesAt)}.
                  </p>
                ) : item.reason.kind === 'newer-version' ? (
                  <p className="text-sm text-muted-foreground">
                    Written with schema version {item.reason.version}. Update {item.appName} to
                    apply it.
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
