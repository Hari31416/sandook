import type { Sdk } from '@sandook/sdk';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@sandook/ui';
import { MarkdownView } from '@sandook/ui/markdown';
import { ArrowLeft, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { deleteScan, loadPages, PAGES, sendText, textOf, type PageData, type Scan } from './scans';
import { message } from './use-reading';

/** Where the source file is. */
type Source = 'here' | 'elsewhere' | 'gone';

export function ScanView({
  sdk,
  scan,
  page,
  busy,
  status,
  onReadAgain,
  onBack,
  onError,
}: {
  sdk: Sdk;
  scan: Scan | undefined;
  /** The one to show first. */
  page: number | undefined;
  busy: boolean;
  status: ReactNode;
  onReadAgain: (scan: Scan) => void;
  onBack: () => void;
  onError: (message: string | undefined) => void;
}) {
  const [pages, setPages] = useState<PageData[] | undefined>(undefined);
  const [source, setSource] = useState<Source | undefined>(undefined);
  const [deleting, setDeleting] = useState(false);
  const wanted = useRef<HTMLElement>(null);
  const id = scan?.id;
  const sourceFile = scan?.sourceFile;

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setPages(await loadPages(sdk, id));
    } catch (err) {
      onError(message(err));
    }
  }, [sdk, id, onError]);

  useEffect(() => {
    void load();
    return sdk.records.watch(PAGES, () => void load());
  }, [sdk, load]);

  useEffect(() => {
    if (!sourceFile) return;
    const look = async () => {
      const info = await sdk.files.info(sourceFile).catch(() => undefined);
      setSource(!info ? 'gone' : info.here ? 'here' : 'elsewhere');
    };
    void look();
    return sdk.files.watch((ids) => {
      if (ids.includes(sourceFile)) void look();
    });
  }, [sdk, sourceFile]);

  const loaded = pages !== undefined;
  useEffect(() => {
    if (loaded) wanted.current?.scrollIntoView?.({ block: 'start' });
  }, [loaded, page]);

  const attempt = async (step: () => Promise<void>) => {
    onError(undefined);
    try {
      await step();
    } catch (err) {
      onError(message(err));
    }
  };

  const back = (
    <Button variant="quiet" className="-ml-3 self-start" onClick={onBack}>
      <ArrowLeft aria-hidden="true" />
      All scans
    </Button>
  );

  if (!scan) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 sm:px-8">
        {back}
        <p className="text-muted-foreground">This scan is not on this device.</p>
      </div>
    );
  }

  const text = textOf(pages ?? []);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-8">
      <div className="flex flex-col gap-3">
        {back}
        <h1 className="font-display text-3xl text-foreground [overflow-wrap:anywhere]">
          {scan.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          Read with {scan.model}. It can make mistakes, so please check important details against
          the original.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!text || busy}
            onClick={() => void attempt(() => sendText(sdk, scan.name, text))}
          >
            <Send aria-hidden="true" />
            Send to...
          </Button>
          <Button
            variant="outline"
            disabled={source !== 'here' || busy}
            onClick={() => onReadAgain(scan)}
          >
            <RefreshCw aria-hidden="true" />
            Read again
          </Button>
          <Button variant="quiet-destructive" disabled={busy} onClick={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" />
            Delete
          </Button>
        </div>
        {source === 'elsewhere' ? (
          <p className="text-sm text-muted-foreground">
            The file is still on your other device, so you can read it again once it arrives here.
          </p>
        ) : null}
      </div>
      {status}

      {pages?.map((each) => (
        <section
          key={each.number}
          ref={each.number === page ? wanted : undefined}
          aria-label={`Page ${each.number}`}
          className="rounded-md border border-border bg-card px-5 py-4"
        >
          <h2 className="pb-2 text-sm font-medium text-muted-foreground">Page {each.number}</h2>
          {each.source === 'failed' ? (
            <p className="text-warning">This page could not be read.</p>
          ) : each.text.trim() ? (
            <MarkdownView source={each.text} />
          ) : (
            <p className="text-muted-foreground">There is no text on this page.</p>
          )}
        </section>
      ))}

      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this scan?</DialogTitle>
            <DialogDescription>
              The text goes away here and on the devices you sync with. Notes you made from it stay.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setDeleting(false);
                void attempt(async () => {
                  await deleteScan(sdk, scan);
                  onBack();
                });
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
