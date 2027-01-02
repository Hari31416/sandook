import type { Core, ModelState } from '@sandook/core';
import { Button } from '@sandook/ui';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, formatBytes } from '../format';
import { MODEL_TASKS, TASK_ORDER } from '../model-tasks';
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

/** The models for one task. The radio button picks the one that apps get. */
function TaskModels({
  task,
  models,
  error,
  onChoose,
  onDownload,
  onDelete,
}: {
  task: ModelState['task'];
  models: ModelState[];
  error: string | undefined;
  onChoose: (model: ModelState) => void;
  onDownload: (model: ModelState) => void;
  onDelete: (model: ModelState) => void;
}) {
  const { title, description, parts } = MODEL_TASKS[task];
  const headingId = `${task}-models-heading`;
  return (
    <section
      className="rounded-lg border border-border bg-card px-5 pt-5 sm:px-6"
      aria-labelledby={headingId}
    >
      <h2 id={headingId} className="text-lg font-semibold text-foreground">
        {title}
      </h2>
      <p className="text-sm text-muted-foreground">{description}</p>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <ul className="mt-4 flex flex-col">
        {models.map((model) => {
          const { id, name, status, chosen, bytes } = model;
          const more = model.parts.some((part) => !model.downloaded.includes(part.id));
          const action =
            status === 'none'
              ? 'Download'
              : status === 'outdated'
                ? 'Update'
                : status === 'ready' && more
                  ? `Add ${parts}`
                  : undefined;
          return (
            <li
              key={id}
              aria-label={name}
              className="flex flex-wrap items-start justify-end gap-x-4 gap-y-2 border-t border-border py-4"
            >
              <label className="flex min-w-0 flex-1 basis-72 items-start gap-3">
                <input
                  type="radio"
                  name={`${task}-model`}
                  aria-label={`Use ${name}`}
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                  checked={chosen}
                  disabled={status !== 'ready'}
                  onChange={() => onChoose(model)}
                />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="font-semibold text-foreground">{name}</span>
                  <span className="max-w-lg text-sm text-muted-foreground">
                    {model.description}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {statusText(model)}
                  </span>
                </span>
              </label>
              <div className="flex shrink-0 items-center gap-1">
                {action ? (
                  <Button
                    variant={status === 'ready' ? 'quiet' : 'outline'}
                    size="sm"
                    aria-label={`${action}: ${name}`}
                    onClick={() => onDownload(model)}
                  >
                    {action}
                  </Button>
                ) : null}
                {bytes > 0 && status !== 'downloading' ? (
                  <Button
                    variant="quiet-destructive"
                    size="icon"
                    aria-label={`Delete ${name}`}
                    title={`Delete ${name}`}
                    onClick={() => onDelete(model)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ModelsTab({ core }: { core: Core }) {
  const { models, error, load } = useModels(core);
  const [downloading, setDownloading] = useState<ModelState | undefined>(undefined);
  const [deleting, setDeleting] = useState<ModelState | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
  const [chooseError, setChooseError] = useState<
    { task: ModelState['task']; text: string } | undefined
  >(undefined);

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
      setChooseError({
        task: model.task,
        text: errorMessage(err, 'Could not change the model.'),
      });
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

  const used = models.reduce((sum, { bytes }) => sum + bytes, 0);

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        Models run on this device, so your files stay here. They do not sync and are not part of a
        backup.{used > 0 ? ` They take up ${formatBytes(used)} now.` : ''}
      </p>
      {TASK_ORDER.map((task) => (
        <TaskModels
          key={task}
          task={task}
          models={models.filter((model) => model.task === task)}
          error={chooseError?.task === task ? chooseError.text : undefined}
          onChoose={(model) => void choose(model)}
          onDownload={setDownloading}
          onDelete={(model) => {
            setDeleteError(undefined);
            setDeleting(model);
          }}
        />
      ))}

      {downloading ? (
        <ModelDialog
          core={core}
          models={[downloading]}
          title={
            downloading.status === 'ready'
              ? `Add ${MODEL_TASKS[downloading.task].parts} to ${downloading.name}`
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
