import { Button, Progress } from '@sandook/ui';
import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ActionProgressState } from '../types';

export function ActionProgressTray({
  items,
  onDismiss,
}: {
  items: ActionProgressState[];
  onDismiss: (id: string) => void;
}) {
  const dismissTimers = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    for (const item of items) {
      if (item.status === 'done' && !dismissTimers.current.has(item.id)) {
        const handle = window.setTimeout(() => {
          dismissTimers.current.delete(item.id);
          onDismiss(item.id);
        }, 3000);
        dismissTimers.current.set(item.id, handle);
      }
    }
  }, [items, onDismiss]);

  useEffect(() => {
    const timers = dismissTimers.current;
    return () => {
      timers.forEach((handle) => window.clearTimeout(handle));
      timers.clear();
    };
  }, []);

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 z-40 flex flex-col gap-2 sm:left-auto sm:w-80"
    >
      {items.map((item) => {
        const hasTotal = item.total !== undefined && item.total > 0;
        const value = hasTotal
          ? Math.min(item.done, item.total ?? 0)
          : item.status === 'done'
            ? 1
            : 0;
        const max = hasTotal ? (item.total ?? 1) : 1;

        return (
          <div
            key={item.id}
            className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3.5 shadow-[var(--sandook-shadow-md)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{item.actionTitle}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {item.appName}
                  {item.status === 'running'
                    ? hasTotal
                      ? ` · ${item.done} of ${item.total}`
                      : ' · Running'
                    : item.status === 'done'
                      ? ' · Finished'
                      : item.status === 'cancelled'
                        ? ' · Cancelled'
                        : ` · ${item.errorMessage ?? 'Failed'}`}
                </p>
              </div>
              {item.status === 'running' ? (
                <Button variant="outline" onClick={item.cancel}>
                  Cancel
                </Button>
              ) : (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8"
                  aria-label="Dismiss progress"
                  onClick={() => onDismiss(item.id)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            {item.status === 'running' || item.status === 'done' ? (
              <Progress value={value} max={max} aria-label={`${item.actionTitle} progress`} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
