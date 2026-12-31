import { defineLogic, matchesMime, SdkError, type Item } from '@sandook/sdk';
import { checkNoteSize, deriveTitle, formatNoteRoute } from './text';
import { NOTES_COLLECTION, type NoteData } from './types';

function isSupportedTextItem(item: Item): item is Extract<Item, { kind: 'text' }> {
  return item.kind === 'text' && matchesMime(['text/markdown', 'text/plain'], item.mime);
}

export async function createNoteFromItems(
  items: Item[],
  ctx: {
    sdk: {
      records: {
        batch(
          writes: {
            op: 'put';
            collection: string;
            id: string;
            data: Record<string, string | number>;
          }[],
        ): Promise<void>;
      };
    };
    signal: AbortSignal;
  },
): Promise<{ open: string }> {
  if (ctx.signal.aborted) throw new SdkError('cancelled');
  const textItems = items.filter(isSupportedTextItem);
  if (textItems.length === 0) {
    throw new SdkError('invalid', 'Provide a text or Markdown item to create a note.');
  }

  const body = textItems.map((item) => item.text).join('\n\n');
  const title = deriveTitle(body);
  const data: NoteData = {
    title,
    body,
    createdAt: Date.now(),
  };

  const sizeError = checkNoteSize(data);
  if (sizeError) {
    throw new SdkError('invalid', sizeError);
  }

  const id = crypto.randomUUID();
  await ctx.sdk.records.batch([
    {
      op: 'put',
      collection: NOTES_COLLECTION,
      id,
      data: {
        title: data.title,
        body: data.body,
        createdAt: data.createdAt,
      },
    },
  ]);

  return { open: formatNoteRoute(id) };
}

export default defineLogic({
  actions: {
    create: async (items, ctx) => createNoteFromItems(items, ctx),
  },
});
