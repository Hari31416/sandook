// Draws the test files with the installed Chrome. Run by hand when `pages.ts` changes:
//   node tests/models/make-fixtures.ts
// `locked.pdf` was made once with pypdf from `text.pdf`, with the password "open".
import { writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { chromium, type Page } from 'playwright-core';
import { HINDI, INVOICE, TABLE } from './pages.ts';

const out = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const A4 = { width: 595, height: 842 };

const paragraphs = ([title, ...rest]: string[]) =>
  `<h1>${title}</h1>${rest.map((line) => `<p>${line}</p>`).join('')}`;
const rows = TABLE.map(
  (row, at) =>
    `<tr>${row.map((cell) => (at ? `<td>${cell}</td>` : `<th>${cell}</th>`)).join('')}</tr>`,
).join('');
const html = {
  invoice: paragraphs(INVOICE),
  hindi: paragraphs(HINDI),
  table: `<h1>Parts list</h1><table>${rows}</table><p>Prices are in rupees.</p>`,
};
const document = (body: string) => `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; padding: 70px; font: 19px/1.6 Arial, 'Kohinoor Devanagari', 'Noto Sans Devanagari'; }
  h1 { font-size: 32px } table { border-collapse: collapse } td, th { border: 1px solid; padding: 10px }
</style>${body}`;

/** A page as a cheap scanner gives it: tilted, grainy, grey and compressed. */
async function scan(page: Page, turned = 0): Promise<Buffer> {
  const shot = (await page.screenshot()).toString('base64');
  const jpeg = await page.evaluate(
    async ([data, turn]) => {
      const picture = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${data}`)).blob(),
      );
      const side = turn === 90 || turn === 270;
      const [width, height] = side
        ? [picture.height, picture.width]
        : [picture.width, picture.height];
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      context.fillStyle = '#f4f2ec';
      context.fillRect(0, 0, width, height);
      context.translate(width / 2, height / 2);
      context.rotate(((turn + 0.4) * Math.PI) / 180);
      context.globalCompositeOperation = 'multiply';
      context.drawImage(picture, -picture.width / 2, -picture.height / 2);
      const pixels = context.getImageData(0, 0, width, height);
      let seed = 7;
      for (let at = 0; at < pixels.data.length; at += 4) {
        seed = (seed * 16807) % 2147483647;
        const grain = (seed / 2147483647 - 0.5) * 36;
        for (let channel = 0; channel < 3; channel++) {
          pixels.data[at + channel] = (pixels.data[at + channel] ?? 0) * 0.92 + 8 + grain;
        }
      }
      context.putImageData(pixels, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
    },
    [shot, turned] as const,
  );
  return Buffer.from(jpeg, 'base64');
}

const browser = await chromium.launch({ channel: 'chrome' });
// A4 at 192 dpi.
const page = await browser.newPage({
  viewport: { width: 794, height: 1123 },
  deviceScaleFactor: 2,
});
const show = (name: keyof typeof html) => page.setContent(document(html[name]));
const pdf = () => page.pdf({ format: 'A4', printBackground: true });

await show('invoice');
const invoice = await scan(page);
const upsideDown = await scan(page, 180);
const text = await pdf();
await show('hindi');
const hindi = await scan(page);
await writeFile(out('hindi-text.pdf'), await pdf());
await show('table');
const table = await scan(page);
const sideways = await scan(page, 90);
const otherSide = await scan(page, 270);
await browser.close();

async function make(name: string, pictures: (Buffer | 'blank' | 'text')[]) {
  const made = await PDFDocument.create({ updateMetadata: false });
  for (const picture of pictures) {
    if (picture === 'text') {
      const [copy] = await made.copyPages(await PDFDocument.load(text), [0]);
      if (copy) made.addPage(copy);
      continue;
    }
    const image = picture === 'blank' ? undefined : await made.embedJpg(picture);
    const flat = image && image.width > image.height;
    const size = flat ? { width: A4.height, height: A4.width } : A4;
    const sheet = made.addPage([size.width, size.height]);
    if (image) sheet.drawImage(image, { x: 0, y: 0, ...size });
  }
  await writeFile(out(name), await made.save());
}

await writeFile(out('photo.jpg'), invoice);
await writeFile(out('text.pdf'), text);
await make('scan.pdf', [invoice, hindi, 'blank', table]);
await make('turned.pdf', [upsideDown, sideways, otherSide]);
await make('mixed.pdf', ['text', invoice]);
