import { Button } from '@sandook/ui';
import { Download, FileText, Trash2 } from 'lucide-react';
import { isImageMime } from './attachments';
import type { AttachmentEntry } from './markdown-view';
import { formatFileSize } from './text';

export function AttachmentsBar({
  attachmentIds,
  entries,
  error,
  disabled,
  onExport,
  onRemove,
}: {
  attachmentIds: readonly string[];
  entries: ReadonlyMap<string, AttachmentEntry>;
  error: string | undefined;
  disabled: boolean;
  onExport: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  if (attachmentIds.length === 0 && !error) return null;

  return (
    <section
      aria-label="Attachments"
      className="flex flex-col gap-2 border-t border-border bg-card px-4 py-3 sm:px-6"
    >
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Attachments
      </h2>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {attachmentIds.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {attachmentIds.map((id) => {
            const entry = entries.get(id);
            const name = entry?.name ?? 'Attachment';
            const isImage = entry ? isImageMime(entry.mime) : false;

            return (
              <li
                key={id}
                className="flex items-center justify-between gap-3 rounded-md border border-border bg-background/70 px-3.5 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-3">
                  {entry && isImage && entry.here && entry.url ? (
                    <img
                      src={entry.url}
                      alt={name}
                      className="h-10 w-10 shrink-0 rounded-sm border border-border object-cover"
                    />
                  ) : (
                    <FileText
                      className="h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{name}</p>
                    <p className="text-xs text-muted-foreground">
                      {!entry
                        ? 'Loading...'
                        : entry.missing
                          ? 'Unavailable'
                          : !entry.here
                            ? 'Not on this device yet'
                            : formatFileSize(entry.size)}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {entry && !isImage && entry.here && !entry.missing ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={disabled}
                      onClick={() => onExport(id)}
                      aria-label={`Export ${name}`}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Export</span>
                    </Button>
                  ) : null}
                  <Button
                    variant="quiet-destructive"
                    size="icon"
                    disabled={disabled}
                    onClick={() => onRemove(id)}
                    aria-label={`Remove ${name}`}
                    title={`Remove ${name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
