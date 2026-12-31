import { Button, cn, Input, Label, Textarea } from '@sandook/ui';
import { useEffect, useMemo, useState } from 'react';
import { diffLines } from './diff';
import { displayTitle, formatTimestamp } from './text';
import type { NoteData } from './types';

export interface ConflictVersion {
  key: string;
  label: string;
  updatedAt: number;
  data: NoteData;
}

export function ConflictView({
  versions,
  saving,
  error,
  onKeep,
  onSaveCombined,
  onClose,
}: {
  versions: readonly ConflictVersion[];
  saving: boolean;
  error: string | undefined;
  onKeep: (data: NoteData) => void;
  onSaveCombined: (data: { title: string; body: string; attachments: string[] }) => void;
  onClose?: () => void;
}) {
  const [combinedTitle, setCombinedTitle] = useState(versions[0]?.data.title ?? '');
  const [combinedBody, setCombinedBody] = useState(versions[0]?.data.body ?? '');

  const versionKeys = versions.map((v) => v.key).join('|');
  useEffect(() => {
    const first = versions[0];
    if (first) {
      setCombinedTitle(first.data.title);
      setCombinedBody(first.data.body);
    }
  }, [versionKeys]);

  const allAttachments = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const version of versions) {
      for (const id of version.data.attachments ?? []) {
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
    }
    return out;
  }, [versions]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            This note has multiple versions
          </h2>
          <p className="text-sm text-muted-foreground">
            Nothing is lost until you choose a version to keep or save a combined note below.
          </p>
        </div>
        {onClose ? (
          <Button variant="outline" size="sm" disabled={saving} onClick={onClose}>
            Keep editing
          </Button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {versions.map((version, index) => {
          const other = index === 0 ? versions[1] : versions[0];
          const lines = other ? diffLines(other.data.body, version.data.body) : [];
          const titleDiffers = other ? version.data.title !== other.data.title : false;

          return (
            <section
              key={version.key}
              aria-label={version.label}
              className="flex flex-col justify-between gap-4 rounded-lg border border-border bg-card p-5 shadow-[var(--sandook-shadow-sm)]"
            >
              <div className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2">
                  <h3 className="text-sm font-semibold text-foreground">{version.label}</h3>
                  <span className="font-mono text-xs text-muted-foreground">
                    {formatTimestamp(version.updatedAt)}
                  </span>
                </div>

                <div
                  className={cn(
                    'text-base font-semibold text-foreground',
                    titleDiffers && 'rounded-sm bg-warning-soft px-2 py-1',
                  )}
                >
                  {displayTitle(version.data.title, version.data.body)}
                </div>

                <div className="max-h-72 overflow-auto rounded-sm border border-border bg-background font-mono text-[13px] leading-relaxed">
                  {version.data.body === '' ? (
                    <p className="px-3 py-2 text-muted-foreground">Empty note</p>
                  ) : other ? (
                    <div className="py-1">
                      {lines
                        .filter((line) => line.kind !== 'removed')
                        .map((line, lineIndex) => (
                          <div
                            key={lineIndex}
                            className={cn(
                              'whitespace-pre-wrap break-words px-3 py-0.5',
                              line.kind === 'added'
                                ? 'bg-success-soft text-foreground'
                                : 'text-muted-foreground',
                            )}
                          >
                            <span className="mr-2 select-none font-mono text-xs text-muted-foreground">
                              {line.kind === 'added' ? '+' : ' '}
                            </span>
                            {line.text || '\u00a0'}
                          </div>
                        ))}
                    </div>
                  ) : (
                    <pre className="whitespace-pre-wrap break-words px-3 py-2 text-foreground">
                      {version.data.body}
                    </pre>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button disabled={saving} onClick={() => onKeep(version.data)}>
                  Keep this version
                </Button>
                <Button
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setCombinedBody((current) =>
                      current.trim() ? `${current}\n\n${version.data.body}` : version.data.body,
                    );
                    if (!combinedTitle.trim() && version.data.title.trim()) {
                      setCombinedTitle(version.data.title);
                    }
                  }}
                >
                  Append to combined
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      <section
        aria-label="Combined note"
        className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 shadow-[var(--sandook-shadow-sm)]"
      >
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-foreground">Combined text</h3>
          <p className="text-xs text-muted-foreground">
            Edit the text below to keep parts from each version.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="conflict-combined-title">Title</Label>
          <Input
            id="conflict-combined-title"
            value={combinedTitle}
            maxLength={300}
            onChange={(event) => setCombinedTitle(event.target.value)}
            placeholder="Title"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="conflict-combined-body">Body</Label>
          <Textarea
            id="conflict-combined-body"
            value={combinedBody}
            onChange={(event) => setCombinedBody(event.target.value)}
            className="min-h-40 font-mono text-[13px] leading-relaxed"
            placeholder="Write the combined note..."
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            disabled={saving}
            onClick={() =>
              onSaveCombined({
                title: combinedTitle,
                body: combinedBody,
                attachments: allAttachments,
              })
            }
          >
            {saving ? 'Saving...' : 'Save combined'}
          </Button>
        </div>
      </section>
    </div>
  );
}
