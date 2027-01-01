import type { FileInfo } from '@sandook/sdk';
import { Download, Plus, Send, Trash2 } from 'lucide-react';
import { Badge } from '../components/badge';
import { Button } from '../components/button';
import { cn } from '../lib/cn';
import { formatBytes } from '../lib/format-bytes';
import type { FileShelf } from './use-file-shelf';

/** The app's files. Choosing them gives them numbers, because order can matter. */
export function FileShelfList({ shelf, empty }: { shelf: FileShelf; empty: string }) {
  const { files, selected } = shelf;
  return (
    <section aria-label="Files" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-foreground">Files</h2>
        <Button variant="outline" onClick={() => void shelf.add()} disabled={shelf.busy}>
          <Plus aria-hidden="true" />
          Add files
        </Button>
      </div>
      {files?.length === 0 ? (
        <p className="rounded-md border border-dashed border-border-strong px-4 py-8 text-center text-muted-foreground">
          {empty}
        </p>
      ) : null}
      {files?.length ? (
        <ul className="divide-y divide-border rounded-md border border-border bg-card">
          {files.map((file) => (
            <Row
              key={file.id}
              file={file}
              shelf={shelf}
              place={selected.findIndex(({ id }) => id === file.id) + 1}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Row({ file, shelf, place }: { file: FileInfo; shelf: FileShelf; place: number }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 px-3 py-1.5">
      <label
        className={cn(
          'flex min-w-0 flex-1 basis-56 items-center gap-3 py-1.5',
          file.here && !shelf.busy ? 'cursor-pointer' : 'opacity-70',
        )}
      >
        <input
          type="checkbox"
          className="peer sr-only"
          aria-label={file.name}
          checked={place > 0}
          disabled={!file.here || shelf.busy}
          onChange={() => shelf.toggle(file.id)}
        />
        <span
          aria-hidden="true"
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border text-sm font-semibold peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring',
            place > 0
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border-strong bg-card',
          )}
        >
          {place > 0 ? place : null}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium text-foreground">{file.name}</span>
          <span className="block text-sm text-muted-foreground">
            {file.here ? formatBytes(file.size) : 'Still on your other device'}
          </span>
        </span>
        {shelf.made.has(file.id) ? <Badge variant="success">New</Badge> : null}
      </label>
      <div className="flex shrink-0 items-center">
        {file.here ? (
          <>
            <Button
              variant="quiet"
              size="icon"
              aria-label={`Save ${file.name}`}
              title="Save to this computer"
              onClick={() => void shelf.save(file.id)}
            >
              <Download aria-hidden="true" />
            </Button>
            <Button
              variant="quiet"
              size="icon"
              aria-label={`Send ${file.name} to another app`}
              title="Send to another app"
              onClick={() => void shelf.send(file)}
            >
              <Send aria-hidden="true" />
            </Button>
          </>
        ) : null}
        <Button
          variant="quiet-destructive"
          size="icon"
          aria-label={`Remove ${file.name}`}
          title="Remove from this app"
          disabled={shelf.busy}
          onClick={() => void shelf.remove(file.id)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </li>
  );
}
