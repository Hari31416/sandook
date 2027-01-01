import type { FileInfo, Sdk } from '@sandook/sdk';
import {
  Choices,
  Field,
  FileShelfList,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToolForm,
  useFileShelf,
  type NewFile,
} from '@sandook/ui';
import { useState } from 'react';
import type { Level, Source } from './pdf';

const ACCEPT = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const LEVELS = [
  { value: 'light', label: 'Light' },
  { value: 'medium', label: 'Medium' },
  { value: 'strong', label: 'Strong' },
] as const;

const isPdf = (file: FileInfo) => file.mime === 'application/pdf';
const stem = (name: string) => name.replace(/\.[^.]+$/, '');
// The PDF code is large, so it loads on first use.
const loadPdf = () => import('./pdf');

export function PdfTools({ sdk }: { sdk: Sdk }) {
  const shelf = useFileShelf(sdk, ACCEPT);
  const [pages, setPages] = useState('');
  const [level, setLevel] = useState<Level>('medium');

  const { selected, busy } = shelf;
  const pdfs = selected.filter(isPdf);
  const onlyPdfs = pdfs.length === selected.length;
  const onlyPictures = pdfs.length === 0;
  const first = selected[0];

  const source = async (file: FileInfo): Promise<Source> => ({
    name: file.name,
    data: await sdk.files.read(file.id),
  });
  const sources = (files: FileInfo[]) => Promise.all(files.map(source));
  const run = (make: (files: FileInfo[]) => Promise<NewFile[]>) => void shelf.run(make);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 sm:px-8">
      <h1 className="font-display text-3xl text-foreground">PDF tools</h1>
      <FileShelfList shelf={shelf} empty="Add PDFs or pictures to start." />

      <div>
        <Tabs defaultValue="merge">
          <TabsList aria-label="Tools">
            <TabsTrigger value="merge">Merge</TabsTrigger>
            <TabsTrigger value="pages">Take out pages</TabsTrigger>
            <TabsTrigger value="pictures">Pictures to PDF</TabsTrigger>
            <TabsTrigger value="shrink">Shrink</TabsTrigger>
          </TabsList>

          <TabsContent value="merge">
            <ToolForm
              action="Merge"
              busy={busy}
              need={
                selected.length > 1 && onlyPdfs
                  ? undefined
                  : 'Choose two or more PDFs in the order you want them.'
              }
              onRun={() =>
                run(async (files) => {
                  const { mergePdfs } = await loadPdf();
                  const name = `${stem(files[0]?.name ?? '')}-merged.pdf`;
                  return [{ data: await mergePdfs(await sources(files)), name }];
                })
              }
            />
          </TabsContent>

          <TabsContent value="pages">
            <ToolForm
              action="Take out pages"
              busy={busy}
              need={selected.length === 1 && onlyPdfs ? undefined : 'Choose one PDF.'}
              onRun={() =>
                run(async ([file]) => {
                  if (!file) return [];
                  const { takePages } = await loadPdf();
                  const name = `${stem(file.name)}-pages.pdf`;
                  return [{ data: await takePages(await source(file), pages), name }];
                })
              }
            >
              <Field label="Pages" hint="The original PDF will not change.">
                {(props) => (
                  <Input
                    {...props}
                    className="w-56"
                    placeholder="1-3, 5"
                    value={pages}
                    onChange={(event) => setPages(event.target.value)}
                  />
                )}
              </Field>
            </ToolForm>
          </TabsContent>

          <TabsContent value="pictures">
            <ToolForm
              action="Make PDF"
              busy={busy}
              need={
                first && onlyPictures
                  ? undefined
                  : 'Choose pictures in the order you want them. Each picture will be on its own page.'
              }
              onRun={() =>
                run(async (files) => {
                  const [{ picturesToPdf }, { pictureToJpeg }] = await Promise.all([
                    loadPdf(),
                    import('./pictures'),
                  ]);
                  const pictures = [];
                  // One at a time: a decoded photo can take 50 MB or more.
                  for (const file of files) pictures.push(await pictureToJpeg(await source(file)));
                  const name = `${stem(files[0]?.name ?? '')}.pdf`;
                  return [{ data: await picturesToPdf(pictures), name }];
                })
              }
            />
          </TabsContent>

          <TabsContent value="shrink">
            <ToolForm
              action="Shrink"
              busy={busy}
              need={first && onlyPdfs ? undefined : 'Choose one or more PDFs.'}
              onRun={() =>
                run(async (files) => {
                  const [{ shrinkPdf }, { shrinkJpeg }] = await Promise.all([
                    loadPdf(),
                    import('./pictures'),
                  ]);
                  const results: NewFile[] = [];
                  for (const file of files) {
                    const data = await shrinkPdf(await source(file), level, shrinkJpeg);
                    results.push({ data, name: `${stem(file.name)}-small.pdf` });
                  }
                  return results;
                })
              }
            >
              <Choices
                label="How much to compress the photos"
                options={LEVELS}
                value={level}
                onChange={setLevel}
              />
            </ToolForm>
          </TabsContent>
        </Tabs>
        {shelf.error ? (
          <p role="alert" className="mt-4 font-medium text-destructive">
            {shelf.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
