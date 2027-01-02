import type { AppInfo, Core } from '@sandook/core';
import { useEffect, useState } from 'react';
import type { ShellHooksController } from '../shell-hooks';
import { ActionProgressTray } from './action-progress-tray';
import { LazySlot, useRetryableLazy } from './lazy-boundary';

const loadChooseActionDialog = async () => {
  const mod = await import('./choose-action-dialog');
  return { default: mod.ChooseActionDialog };
};

const loadPickFilesDialog = async () => {
  const mod = await import('./pick-files-dialog');
  return { default: mod.PickFilesDialog };
};

const loadSaveFileDialog = async () => {
  const mod = await import('./save-file-dialog');
  return { default: mod.SaveFileDialog };
};

const loadAllowMoreStorageDialog = async () => {
  const mod = await import('./allow-storage-dialog');
  return { default: mod.AllowMoreStorageDialog };
};

const loadNeedModelDialog = async () => {
  const mod = await import('./model-dialog');
  return { default: mod.NeedModelDialog };
};

export function HooksDialogs({
  core,
  apps,
  controller,
}: {
  core: Core;
  apps: AppInfo[];
  controller: ShellHooksController;
}) {
  const [queue, setQueue] = useState(() => controller.getQueue());
  const [progress, setProgress] = useState(() => controller.getProgress());

  const [ChooseActionDialog, retryChooseAction] = useRetryableLazy(loadChooseActionDialog);
  const [PickFilesDialog, retryPickFiles] = useRetryableLazy(loadPickFilesDialog);
  const [SaveFileDialog, retrySaveFile] = useRetryableLazy(loadSaveFileDialog);
  const [AllowMoreStorageDialog, retryAllowStorage] = useRetryableLazy(loadAllowMoreStorageDialog);

  const [NeedModelDialog, retryNeedModel] = useRetryableLazy(loadNeedModelDialog);

  useEffect(() => {
    const sync = () => {
      setQueue(controller.getQueue());
      setProgress(controller.getProgress());
    };
    sync();
    return controller.subscribe(sync);
  }, [controller]);

  const active = queue[0];
  const appName = (key: string) => apps.find((a) => a.key === key)?.manifest.name ?? key;

  const cancelActive = () => {
    if (!active) return;
    if (active.kind === 'chooseAction') {
      retryChooseAction();
      controller.resolvePending(active.id, undefined);
    } else if (active.kind === 'pickFiles') {
      retryPickFiles();
      controller.resolvePending(active.id, []);
    } else if (active.kind === 'saveFile') {
      retrySaveFile();
      controller.resolvePending(active.id, undefined);
    } else if (active.kind === 'allowMoreStorage') {
      retryAllowStorage();
      controller.resolvePending(active.id, false);
    } else if (active.kind === 'needModel') {
      retryNeedModel();
      controller.resolvePending(active.id, false);
    }
  };

  const retryActive = () => {
    if (!active) return;
    if (active.kind === 'chooseAction') retryChooseAction();
    else if (active.kind === 'pickFiles') retryPickFiles();
    else if (active.kind === 'saveFile') retrySaveFile();
    else if (active.kind === 'allowMoreStorage') retryAllowStorage();
    else if (active.kind === 'needModel') retryNeedModel();
  };

  return (
    <>
      {active ? (
        <LazySlot
          message="Could not load this dialog."
          variant="overlay"
          resetKey={active.id}
          fallback={null}
          onRetry={retryActive}
          onDismiss={cancelActive}
        >
          {active.kind === 'chooseAction' ? (
            <ChooseActionDialog
              from={active.from}
              items={active.items}
              choices={active.choices}
              core={core}
              fromName={appName(active.from)}
              onCancel={() => controller.resolvePending(active.id, undefined)}
              onChoose={(choice) => {
                const runOptions = controller.startActionRun(choice.appName, choice.action.title);
                controller.resolvePending(active.id, { choice, ...runOptions });
              }}
            />
          ) : null}

          {active.kind === 'pickFiles' ? (
            <PickFilesDialog
              id={active.id}
              accept={active.accept}
              multiple={active.multiple}
              core={core}
              appName={appName(active.app)}
              onCancel={() => controller.resolvePending(active.id, [])}
              onPick={(files) => controller.resolvePending(active.id, files)}
            />
          ) : null}

          {active.kind === 'saveFile' ? (
            <SaveFileDialog
              id={active.id}
              initialName={active.name}
              data={active.data}
              onDone={() => controller.resolvePending(active.id, undefined)}
            />
          ) : null}

          {active.kind === 'allowMoreStorage' ? (
            <AllowMoreStorageDialog
              appName={appName(active.app)}
              usedBytes={active.usedBytes}
              onDecision={(allow) => controller.resolvePending(active.id, allow)}
            />
          ) : null}

          {active.kind === 'needModel' ? (
            <NeedModelDialog
              core={core}
              task={active.task}
              appName={appName(active.app)}
              onDecision={(ready) => controller.resolvePending(active.id, ready)}
            />
          ) : null}
        </LazySlot>
      ) : null}

      {progress.length > 0 ? (
        <ActionProgressTray items={progress} onDismiss={(id) => controller.dismissProgress(id)} />
      ) : null}
    </>
  );
}
