import type { AppInfo, Core } from '@sandook/core';
import { useEffect, useState } from 'react';
import type { ShellHooksController } from '../shell-hooks';
import { ActionProgressTray } from './action-progress-tray';
import { AllowMoreStorageDialog } from './allow-storage-dialog';
import { ChooseActionDialog } from './choose-action-dialog';
import { PickFilesDialog } from './pick-files-dialog';
import { SaveFileDialog } from './save-file-dialog';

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

  return (
    <>
      {active?.kind === 'chooseAction' ? (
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

      {active?.kind === 'pickFiles' ? (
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

      {active?.kind === 'saveFile' ? (
        <SaveFileDialog
          id={active.id}
          initialName={active.name}
          data={active.data}
          onDone={() => controller.resolvePending(active.id, undefined)}
        />
      ) : null}

      {active?.kind === 'allowMoreStorage' ? (
        <AllowMoreStorageDialog
          appName={appName(active.app)}
          usedBytes={active.usedBytes}
          onDecision={(allow) => controller.resolvePending(active.id, allow)}
        />
      ) : null}

      {progress.length > 0 ? (
        <ActionProgressTray items={progress} onDismiss={(id) => controller.dismissProgress(id)} />
      ) : null}
    </>
  );
}
