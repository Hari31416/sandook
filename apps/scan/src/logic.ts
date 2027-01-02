import { defineLogic, matchesMime, SdkError, type Item, type Write } from '@sandook/sdk';
import { ACCEPT, readFile, scanRoute, textOf, toItem } from './scans';

export default defineLogic({
  actions: {
    'extract-text': async (input, { sdk, signal, progress }) => {
      const files = input.flatMap((item) =>
        item.kind === 'file' && matchesMime(ACCEPT, item.mime) ? [item.fileId] : [],
      );
      if (files.length === 0) throw new SdkError('invalid', 'Choose a PDF or a picture.');

      const results: { id: string; name: string; text: string; writes: Write[] }[] = [];
      for (const [at, fileId] of files.entries()) {
        const file = await sdk.files.info(fileId);
        if (!file) throw new SdkError('not-found', 'The file is gone.');
        const { id, pages, writes } = await readFile(sdk, file, {
          signal,
          // With several files, a file is a step, since the pages of the next are not known yet.
          onProgress: (done, total) => files.length === 1 && progress(done, total),
        });
        results.push({ id, name: file.name, text: textOf(pages), writes });
        if (files.length > 1) progress(at + 1, files.length);
      }
      if (signal.aborted) throw new SdkError('cancelled');
      // One file can fill most of a batch.
      for (const { writes } of results) await sdk.records.batch(writes);
      const items: Item[] = [];
      for (const { name, text } of results) items.push(await toItem(sdk, name, text));
      const [first] = results;
      return {
        items,
        open: results.length === 1 && first ? scanRoute(first.id) : '/',
      };
    },
  },
});
