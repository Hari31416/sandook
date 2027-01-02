import { type Sdk } from '@sandook/sdk';
import { Button, Progress } from '@sandook/ui';
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ScanView } from './scan-view';
import {
  ACCEPT,
  listAll,
  parseRoute,
  SCANS,
  scanRoute,
  type Route,
  type Scan,
  type ScanData,
} from './scans';
import { message, useReading, type Reading } from './use-reading';

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const pagesText = (count: number) => `${count} ${count === 1 ? 'page' : 'pages'}`;

export function ScanApp({ sdk }: { sdk: Sdk }) {
  const [route, setRoute] = useState<Route | undefined>(undefined);
  const [scans, setScans] = useState<Scan[] | undefined>(undefined);
  const { reading, error, setError, read, cancel } = useReading(sdk);

  useEffect(() => {
    let active = true;
    const open = (path: string) => active && setRoute(parseRoute(path));
    const stop = sdk.route.watch(open);
    void sdk.route.current().then(open);
    return () => {
      active = false;
      stop();
    };
  }, [sdk]);

  const load = useCallback(async () => {
    try {
      const found = await listAll<ScanData>(sdk, SCANS, { index: 'createdAt', order: 'desc' });
      setScans(
        found.map(({ id, data }) => ({ ...data, id })).sort((a, b) => b.createdAt - a.createdAt),
      );
    } catch (err) {
      setError(message(err));
    }
  }, [sdk, setError]);

  useEffect(() => {
    void load();
    return sdk.records.watch(SCANS, () => void load());
  }, [sdk, load]);

  const add = async () => {
    try {
      const [file] = await sdk.files.pick({ accept: ACCEPT });
      if (!file) return;
      const id = await read(file);
      if (id) {
        await load();
        await sdk.route.go(scanRoute(id));
      }
      // Nothing refers to it, so it would only take space.
      if (!id && !scans?.some(({ sourceFile }) => sourceFile === file.id)) {
        await sdk.files.remove(file.id);
      }
    } catch (err) {
      setError(message(err));
    }
  };

  if (!route || !scans) {
    return error ? (
      <p role="alert" className="p-6 text-destructive">
        {error}
      </p>
    ) : null;
  }

  const status = (
    <>
      {reading ? <ReadingStatus reading={reading} onCancel={cancel} /> : null}
      {error ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive-soft px-4 py-3 text-destructive"
        >
          {error}
        </p>
      ) : null}
    </>
  );

  if (route.view === 'scan') {
    return (
      <ScanView
        key={route.id}
        sdk={sdk}
        scan={scans.find(({ id }) => id === route.id)}
        page={route.page}
        busy={reading !== undefined}
        status={status}
        onReadAgain={(scan) => void read({ id: scan.sourceFile, name: scan.name }, scan)}
        onBack={() => void sdk.route.go('/')}
        onError={setError}
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl text-foreground">Scan</h1>
        <Button onClick={() => void add()} disabled={reading !== undefined}>
          <Plus aria-hidden="true" />
          Scan a file
        </Button>
      </div>
      {status}
      {scans.length === 0 ? (
        reading ? null : (
          <p className="rounded-md border border-dashed border-border-strong px-4 py-8 text-center text-muted-foreground">
            Choose a PDF or a picture, and its text will show up here.
          </p>
        )
      ) : (
        <ul
          aria-label="Scans"
          className="divide-y divide-border rounded-md border border-border bg-card"
        >
          {scans.map(({ id, name, pageCount, createdAt }) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => void sdk.route.go(scanRoute(id))}
                className="flex w-full cursor-pointer flex-col gap-0.5 px-4 py-3 text-left hover:bg-secondary"
              >
                <span className="max-w-full truncate font-medium text-foreground">{name}</span>
                <span className="text-sm text-muted-foreground">
                  {pagesText(pageCount)} · {day.format(createdAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReadingStatus({ reading, onCancel }: { reading: Reading; onCancel: () => void }) {
  const { name, progress } = reading;
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium text-foreground">Reading {name}</p>
          <p role="status" className="text-sm text-muted-foreground tabular-nums">
            {progress && progress.done < progress.total
              ? `Page ${progress.done + 1} of ${progress.total}`
              : progress
                ? 'Saving the text'
                : 'Getting ready'}
          </p>
        </div>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <Progress
        value={progress?.done ?? 0}
        max={progress?.total || 1}
        aria-label={`Reading ${name}`}
      />
    </div>
  );
}
