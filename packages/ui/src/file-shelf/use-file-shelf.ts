import { matchesMime, SdkError, type FileInfo, type Sdk } from '@sandook/sdk';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface NewFile {
  data: Blob;
  name: string;
}

export interface FileShelf {
  /** Every file the app can reach and can use, newest first. Undefined until loaded. */
  files: FileInfo[] | undefined;
  /** In the order they were chosen. */
  selected: FileInfo[];
  /** Made by the last run. */
  made: ReadonlySet<string>;
  busy: boolean;
  error: string | undefined;
  toggle(id: string): void;
  add(): Promise<void>;
  remove(id: string): Promise<void>;
  save(id: string): Promise<void>;
  send(file: FileInfo): Promise<void>;
  /** Stores what `make` returns. Nothing is stored if it throws. */
  run(make: (files: FileInfo[]) => Promise<NewFile[]>): Promise<void>;
}

/** The route an "open" action returns, which selects the files it was given. */
export const openRoute = (ids: readonly string[]) => `/open/${ids.join(',')}`;

function idsIn(path: string): string[] {
  const found = /^\/open\/([^/?#]+)$/.exec(path)?.[1];
  return found ? found.split(',') : [];
}

function message(error: unknown): string {
  if (error instanceof SdkError && error.code === 'quota') return 'Storage is full.';
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong.';
}

/** State for an app that turns files into other files. `accept` must be a constant. */
export function useFileShelf(sdk: Sdk, accept: string[]): FileShelf {
  const [files, setFiles] = useState<FileInfo[]>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [made, setMade] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const working = useRef(false);

  const reload = useCallback(async () => {
    const all = await sdk.files.list();
    setFiles(
      all
        .filter((file) => matchesMime(accept, file.mime))
        .sort((a, b) => b.createdAt - a.createdAt),
    );
  }, [sdk, accept]);

  const attempt = useCallback(async (step: () => Promise<void>) => {
    setError(undefined);
    try {
      await step();
    } catch (caught) {
      if (!(caught instanceof SdkError && caught.code === 'cancelled')) setError(message(caught));
    }
  }, []);

  useEffect(() => {
    const open = (path: string) =>
      void attempt(async () => {
        await reload();
        const ids = idsIn(path);
        if (ids.length > 0) setChosen(ids);
      });
    // Another tab or a linked device may have added files meanwhile.
    const refresh = () => void attempt(reload);
    const stop = sdk.route.watch(open);
    void sdk.route.current().then(open);
    window.addEventListener('focus', refresh);
    return () => {
      stop();
      window.removeEventListener('focus', refresh);
    };
  }, [sdk, attempt, reload]);

  const selected = chosen.flatMap((id) => files?.find((file) => file.id === id && file.here) ?? []);

  return {
    files,
    selected,
    made,
    busy,
    error,
    toggle: (id) =>
      setChosen((ids) => (ids.includes(id) ? ids.filter((each) => each !== id) : [...ids, id])),
    add: () =>
      attempt(async () => {
        const picked = await sdk.files.pick({ accept, multiple: true });
        await reload();
        setChosen((ids) => [...new Set([...ids, ...picked.map((file) => file.id)])]);
      }),
    remove: (id) =>
      attempt(async () => {
        await sdk.files.remove(id);
        setChosen((ids) => ids.filter((each) => each !== id));
        await reload();
      }),
    save: (id) => attempt(() => sdk.files.export(id)),
    send: (file) =>
      attempt(async () => {
        await sdk.actions.send([{ kind: 'file', mime: file.mime, fileId: file.id }]);
        // The other app may have sent a file back.
        await reload();
      }),
    run: async (make) => {
      if (working.current) return;
      working.current = true;
      setBusy(true);
      try {
        await attempt(async () => {
          const results = await make(selected);
          const ids: string[] = [];
          for (const { data, name } of results) {
            ids.push((await sdk.files.create(data, { name })).id);
          }
          setMade(new Set(ids));
          await reload();
        });
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
  };
}
