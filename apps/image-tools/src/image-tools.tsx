import type { Sdk } from '@sandook/sdk';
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
import { convert, resize, shrink, type Format, type Result, type Source } from './convert';
import { MAX_SIDE } from './size';

const ACCEPT = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'];
const JPEG = { value: 'image/jpeg', label: 'JPEG' } as const;
const WEBP = { value: 'image/webp', label: 'WebP' } as const;
const PNG = { value: 'image/png', label: 'PNG' } as const;

/** Undefined for an empty or wrong number. */
function whole(text: string): number | undefined {
  const value = Number(text);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

export function ImageTools({ sdk }: { sdk: Sdk }) {
  const shelf = useFileShelf(sdk, ACCEPT);
  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [kilobytes, setKilobytes] = useState('200');
  const [small, setSmall] = useState<'image/jpeg' | 'image/webp'>('image/jpeg');
  const [format, setFormat] = useState<Format>('image/png');

  const { busy } = shelf;
  const noPictures = shelf.selected.length === 0 ? 'Choose one or more pictures.' : undefined;
  const limit = whole(kilobytes);
  const [wide, high] = [whole(width), whole(height)];

  const each = (make: (source: Source) => Promise<Result>) =>
    void shelf.run(async (files) => {
      const results: NewFile[] = [];
      // One at a time: a decoded photo can take 50 MB or more.
      for (const file of files) {
        results.push(await make({ name: file.name, data: await sdk.files.read(file.id) }));
      }
      return results;
    });

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 sm:px-8">
      <h1 className="font-display text-3xl text-foreground">Image tools</h1>
      <FileShelfList shelf={shelf} empty="Add pictures to start." />

      <div>
        <Tabs defaultValue="resize">
          <TabsList aria-label="Tools">
            <TabsTrigger value="resize">Resize</TabsTrigger>
            <TabsTrigger value="shrink">Shrink</TabsTrigger>
            <TabsTrigger value="convert">Convert</TabsTrigger>
          </TabsList>

          <TabsContent value="resize">
            <ToolForm
              action="Resize"
              busy={busy}
              need={noPictures ?? (wide || high ? undefined : 'Enter a width or a height.')}
              onRun={() =>
                each((source) =>
                  resize(source, { ...(wide && { width: wide }), ...(high && { height: high }) }),
                )
              }
            >
              <div className="flex flex-wrap gap-4">
                <Field label="Width in pixels">
                  {(props) => (
                    <Input
                      {...props}
                      type="number"
                      min={1}
                      max={MAX_SIDE}
                      className="w-40"
                      value={width}
                      onChange={(event) => setWidth(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Height in pixels">
                  {(props) => (
                    <Input
                      {...props}
                      type="number"
                      min={1}
                      max={MAX_SIDE}
                      className="w-40"
                      value={height}
                      onChange={(event) => setHeight(event.target.value)}
                    />
                  )}
                </Field>
              </div>
              <p className="text-sm text-muted-foreground">
                Leave one of them empty to keep the proportions.
              </p>
            </ToolForm>
          </TabsContent>

          <TabsContent value="shrink">
            <ToolForm
              action="Shrink"
              busy={busy}
              need={noPictures ?? (limit ? undefined : 'Enter a size in KB.')}
              onRun={() => limit && each(async (source) => shrink(source, limit * 1024, small))}
            >
              <Field label="Largest size in KB">
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min={1}
                    className="w-40"
                    value={kilobytes}
                    onChange={(event) => setKilobytes(event.target.value)}
                  />
                )}
              </Field>
              <Choices label="Save as" options={[JPEG, WEBP]} value={small} onChange={setSmall} />
            </ToolForm>
          </TabsContent>

          <TabsContent value="convert">
            <ToolForm
              action="Convert"
              busy={busy}
              need={noPictures}
              onRun={() => each((source) => convert(source, format))}
            >
              <Choices
                label="Convert to"
                options={[PNG, JPEG, WEBP]}
                value={format}
                onChange={setFormat}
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
