import type { Core, ModelState } from '@sandook/core';
import { Badge, Button } from '@sandook/ui';
import { useState } from 'react';
import { errorMessage, formatBytes } from '../format';
import { useModels } from '../use-models';
import { ConfirmDialog } from './confirm-dialog';
import { ModelDialog } from './model-dialog';

function statusText({ status, bytes, parts, downloaded }: ModelState): string {
  if (status === 'downloading') return 'Downloading';
  if (status === 'outdated') return `Needs an update · ${formatBytes(bytes)} on this device`;
  if (status === 'none') {
    return bytes > 0 ? `Download not finished · ${formatBytes(bytes)}` : 'Not downloaded';
  }
  const names = parts.filter(({ id }) => downloaded.includes(id)).map(({ name }) => name);
  return `${formatBytes(bytes)} · ${names.join(', ')}`;
}

export function ModelsTab({ core }: { core: Core }) {
  const { models, error, load } = useModels(core);
  const [downloading, setDownloading] = useState<ModelState | undefined>(undefined);
  const [deleting, setDeleting] = useState<ModelState | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
  const [chooseError, setChooseError] = useState<string | undefined>(undefined);

  if (error) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 text-sm text-destructive">
        <p>{error}</p>
        <Button variant="outline" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    );
  }
  if (!models) return <p className="text-sm text-muted-foreground">Loading models...</p>;

  const choose = async (model: ModelState) => {
    setChooseError(undefined);
    try {
      await core.models.choose(model.task, model.id);
    } catch (err) {
      setChooseError(errorMessage(err, 'Could not change the model.'));
    }
  };

  const remove = async (model: ModelState) => {
    setBusy(true);
    setDeleteError(undefined);
    try {
      await core.models.remove(model.id);
      setDeleting(undefined);
    } catch (err) {
      setDeleteError(errorMessage(err, 'Could not delete the model.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section
        className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5 sm:p-6"
        aria-labelledby="ocr-models-heading"
      >
        <div>
          <h2 id="ocr-models-heading" className="text-lg font-semibold text-foreground">
            Reading text
          </h2>
          <p className="text-sm text-muted-foreground">
            Apps use one of these models to read text from PDFs and pictures. It runs on this
            device, so your files stay here. Models do not sync and are not part of a backup.
          </p>
        </div>
        {chooseError ? (
          <p role="alert" className="text-sm text-destructive">
            {chooseError}
          </p>
        ) : null}
        <ul className="flex flex-col">
          {models.map((model) => {
            const { id, name, status, chosen, bytes } = model;
            const more = model.parts.some((part) => !model.downloaded.includes(part.id));
            const action =
              status === 'none'
                ? 'Download'
                : status === 'outdated'
                  ? 'Update'
                  : status === 'ready' && more
                    ? 'Add languages'
                    : undefined;
            return (
              <li
                key={id}
                aria-label={name}
                className="flex flex-col gap-3 border-t border-border py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{name}</span>
                    {chosen ? <Badge variant="neutral">In use</Badge> : null}
                  </div>
                  <p className="max-w-md text-sm text-muted-foreground">{model.description}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">{statusText(model)}</p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {status === 'ready' && !chosen ? (
                    <Button
                      variant="outline"
                      aria-label={`Use ${name}`}
                      onClick={() => void choose(model)}
                    >
                      Use this model
                    </Button>
                  ) : null}
                  {action ? (
                    <Button
                      variant="outline"
                      aria-label={`${action}: ${name}`}
                      onClick={() => setDownloading(model)}
                    >
                      {action}
                    </Button>
                  ) : null}
                  {bytes > 0 && status !== 'downloading' ? (
                    <Button
                      variant="quiet-destructive"
                      aria-label={`Delete ${name}`}
                      onClick={() => {
                        setDeleteError(undefined);
                        setDeleting(model);
                      }}
                    >
                      Delete
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {downloading ? (
        <ModelDialog
          core={core}
          models={[downloading]}
          title={
            downloading.status === 'ready'
              ? `Add languages to ${downloading.name}`
              : `Download ${downloading.name}`
          }
          description={downloading.description}
          onDone={() => setDownloading(undefined)}
          onClose={() => setDownloading(undefined)}
        />
      ) : null}

      <ConfirmDialog
        open={deleting !== undefined}
        title={`Delete ${deleting?.name ?? 'model'}?`}
        description={`This frees up ${formatBytes(deleting?.bytes ?? 0)} and stops anything it is reading now. You can download it again later.`}
        confirmLabel="Delete"
        destructive
        busy={busy}
        error={deleteError}
        onConfirm={() => {
          if (deleting) void remove(deleting);
        }}
        onClose={() => setDeleting(undefined)}
      />
    </div>
  );
}
