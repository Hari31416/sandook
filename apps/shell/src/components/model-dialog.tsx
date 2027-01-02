import type { Core, ModelState } from '@sandook/core';
import { SdkError } from '@sandook/sdk';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Progress,
} from '@sandook/ui';
import { useEffect, useRef, useState } from 'react';
import { errorMessage, formatBytes } from '../format';
import { MODEL_TASKS } from '../model-tasks';
import { useModels } from '../use-models';
import { ChoiceList } from './choice-list';

const CHECK = 'mt-0.5 h-4 w-4 shrink-0 accent-primary';
const LINK = 'underline underline-offset-4';

const sizeOf = (parts: ModelState['parts']) => parts.reduce((sum, { bytes }) => sum + bytes, 0);

/** What is ticked at first. Parts that are here stay. */
const startWith = (model: ModelState) =>
  model.parts
    .filter(({ id, required, suggested }) => required || suggested || model.downloaded.includes(id))
    .map(({ id }) => id);

/** Downloads one of `models`. Nothing is fetched before the user presses the button. */
export function ModelDialog({
  core,
  models,
  title,
  description,
  onDone,
  onClose,
}: {
  core: Core;
  models: ModelState[];
  title: string;
  description: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const [id, setId] = useState(models[0]?.id);
  const model = models.find((each) => each.id === id) ?? models[0];
  const [ticked, setTicked] = useState(() => model && startWith(model));
  const [agreed, setAgreed] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const running = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => running.current?.abort(), []);

  if (!model || !ticked) return null;
  const { licence, source, parts, downloaded, status } = model;
  const wanted = parts.filter((part) => ticked.includes(part.id));
  // A model that is out of date mostly has to come again.
  const missing = wanted.filter((part) => status !== 'ready' || !downloaded.includes(part.id));
  const size = formatBytes(sizeOf(missing));
  const needsLicence = licence.accept !== undefined && status !== 'ready';

  const choose = (next: string) => {
    const other = models.find((each) => each.id === next);
    if (!other) return;
    setId(next);
    setTicked(startWith(other));
    setAgreed(false);
    setError(undefined);
  };

  const download = async () => {
    const stop = new AbortController();
    running.current = stop;
    setError(undefined);
    setProgress({ done: 0, total: 1 });
    try {
      await core.models.download(model.id, {
        parts: ticked,
        acceptLicence: agreed,
        signal: stop.signal,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      running.current = undefined;
      onDone();
    } catch (err) {
      running.current = undefined;
      setProgress(undefined);
      if (!(err instanceof SdkError && err.code === 'cancelled')) {
        setError(errorMessage(err, 'Could not download the model.'));
      }
    }
  };

  const optional = parts.filter(({ required }) => !required);
  return (
    <Dialog open onOpenChange={(open) => (!open && !progress ? onClose() : undefined)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {progress ? (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-foreground">Downloading {model.name}</p>
            <Progress
              value={progress.done}
              max={progress.total}
              aria-label={`Downloading ${model.name}`}
            />
            <p className="text-muted-foreground tabular-nums">
              {progress.total > 1
                ? `${formatBytes(progress.done)} of ${formatBytes(progress.total)}`
                : 'Starting...'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-5 text-sm">
            {models.length > 1 ? (
              <ChoiceList
                legend="Model"
                value={model.id}
                onChange={choose}
                choices={models.map((each) => ({
                  value: each.id,
                  label: each.name,
                  hint: each.description,
                }))}
              />
            ) : null}

            {optional.length > 0 ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="pb-1 font-medium text-foreground first-letter:uppercase">
                  {MODEL_TASKS[model.task].parts}
                </legend>
                {parts.map((part) => {
                  const fixed = part.required || downloaded.includes(part.id);
                  return (
                    <label key={part.id} className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        className={CHECK}
                        checked={ticked.includes(part.id)}
                        disabled={fixed}
                        onChange={(event) =>
                          setTicked(
                            event.target.checked
                              ? [...ticked, part.id]
                              : ticked.filter((each) => each !== part.id),
                          )
                        }
                      />
                      <span className="text-foreground">
                        {part.name}{' '}
                        <span className="text-muted-foreground tabular-nums">
                          ({formatBytes(part.bytes)})
                        </span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            ) : null}

            {needsLicence ? (
              <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/50 p-3">
                <p className="text-foreground">{licence.accept}</p>
                <label className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    className={CHECK}
                    checked={agreed}
                    onChange={(event) => setAgreed(event.target.checked)}
                  />
                  <span className="text-foreground">
                    I agree to the{' '}
                    <a href={licence.url} target="_blank" rel="noreferrer" className={LINK}>
                      {licence.name}
                    </a>
                  </span>
                </label>
              </div>
            ) : null}

            <p className="text-muted-foreground">
              The model comes from {source}, which will see your IP address.
              {needsLicence ? null : (
                <>
                  {' '}
                  Its licence is{' '}
                  <a href={licence.url} target="_blank" rel="noreferrer" className={LINK}>
                    {licence.name}
                  </a>
                  .
                </>
              )}
            </p>

            {error ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-destructive"
              >
                {error}
              </p>
            ) : null}
          </div>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => (progress ? running.current?.abort() : onClose())}
          >
            {progress ? 'Cancel download' : 'Cancel'}
          </Button>
          {progress ? null : (
            <Button
              disabled={missing.length === 0 || (needsLicence && !agreed)}
              onClick={() => void download()}
            >
              Download ({size})
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Behind the `needModel` hook. */
export function NeedModelDialog({
  core,
  appName,
  task,
  onDecision,
}: {
  core: Core;
  appName: string;
  task: ModelState['task'];
  onDecision: (ready: boolean) => void;
}) {
  const { models, error } = useModels(core);
  const usable = models?.filter((model) => model.task === task);
  // Also when another tab has downloaded one in the meantime.
  const ready = usable?.some(({ status }) => status === 'ready') ?? false;
  useEffect(() => {
    if (ready) onDecision(true);
  }, [ready, onDecision]);

  // The boundary around the dialog offers to try again.
  if (error) throw new Error(error);
  if (!usable) return null;
  return (
    <ModelDialog
      core={core}
      models={usable}
      title={`Download a model to ${MODEL_TASKS[task].short}`}
      description={`${appName} needs a model to ${MODEL_TASKS[task].purpose}. You download it once, and then it runs on this device, so your files stay here.`}
      onDone={() => onDecision(true)}
      onClose={() => onDecision(false)}
    />
  );
}
