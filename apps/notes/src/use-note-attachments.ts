import { SdkError, type FileInfo, type Sdk } from '@sandook/sdk';
import { useEffect, useRef, useState } from 'react';
import { isImageMime } from './attachments';
import type { AttachmentEntry } from '@sandook/ui/markdown';

function errorText(err: unknown, fallback: string): string {
  if (err instanceof SdkError && err.message && err.message !== err.code) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/** Loads attachment metadata and manages local object URLs, revoking them when unused or unmounted. */
export function useNoteAttachments(
  sdk: Sdk,
  attachmentIds: readonly string[],
): ReadonlyMap<string, AttachmentEntry> {
  const [entries, setEntries] = useState<ReadonlyMap<string, AttachmentEntry>>(() => new Map());
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const key = attachmentIds.join('\0');

  useEffect(() => {
    const idSet = new Set(attachmentIds);

    for (const [id, url] of objectUrlsRef.current) {
      if (!idSet.has(id)) {
        URL.revokeObjectURL(url);
        objectUrlsRef.current.delete(id);
      }
    }

    if (attachmentIds.length === 0) {
      setEntries(new Map());
      return;
    }

    let cancelled = false;

    const load = async () => {
      const next = new Map<string, AttachmentEntry>();
      for (const id of attachmentIds) {
        let info: FileInfo | undefined;
        try {
          info = await sdk.files.info(id);
        } catch {
          info = undefined;
        }
        if (cancelled) return;

        if (!info) {
          next.set(id, {
            id,
            name: 'Unavailable attachment',
            mime: 'application/octet-stream',
            size: 0,
            here: false,
            missing: true,
          });
          continue;
        }

        let url = objectUrlsRef.current.get(id);
        if (info.here && isImageMime(info.mime) && !url) {
          try {
            const blob = await sdk.files.read(id);
            if (cancelled) return;
            url = URL.createObjectURL(blob);
            objectUrlsRef.current.set(id, url);
          } catch (err) {
            next.set(id, {
              id,
              name: info.name,
              mime: info.mime,
              size: info.size,
              here: info.here,
              error: errorText(err, 'Could not load image.'),
            });
            continue;
          }
        }

        next.set(id, {
          id,
          name: info.name,
          mime: info.mime,
          size: info.size,
          here: info.here,
          ...(url ? { url } : {}),
        });
      }

      if (!cancelled) {
        setEntries(next);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [key, sdk]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls.values()) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  return entries;
}
