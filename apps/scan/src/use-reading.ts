import { SdkError, type FileInfo, type Sdk } from '@sandook/sdk';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readFile, type Scan } from './scans';

export interface Reading {
  name: string;
  /** Undefined while the model is not ready. */
  progress?: { done: number; total: number };
}

export function message(error: unknown): string {
  if (error instanceof SdkError) {
    if (error.code === 'not-here') return 'This file has not arrived from your other device yet.';
    if (error.message !== error.code) return error.message;
  }
  return 'Something went wrong. Please try again.';
}

/** Reads one file at a time. Leaving the app or cancelling writes nothing. */
export function useReading(sdk: Sdk) {
  const [reading, setReading] = useState<Reading | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const running = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => running.current?.abort(), []);

  /** Gives the ID of the scan, or undefined if there is none. */
  const read = useCallback(
    async (file: Pick<FileInfo, 'id' | 'name'>, before?: Scan): Promise<string | undefined> => {
      if (running.current) return undefined;
      const stop = new AbortController();
      running.current = stop;
      setError(undefined);
      setReading({ name: file.name });
      try {
        const { id, writes } = await readFile(
          sdk,
          file,
          {
            signal: stop.signal,
            onProgress: (done, total) => setReading({ name: file.name, progress: { done, total } }),
          },
          before,
        );
        if (stop.signal.aborted) return undefined;
        await sdk.records.batch(writes);
        return id;
      } catch (err) {
        if (!(err instanceof SdkError && err.code === 'cancelled')) setError(message(err));
        return undefined;
      } finally {
        running.current = undefined;
        setReading(undefined);
      }
    },
    [sdk],
  );

  return { reading, error, setError, read, cancel: () => running.current?.abort() };
}
