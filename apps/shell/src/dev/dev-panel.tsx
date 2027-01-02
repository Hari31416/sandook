import type { FakeCore, FakeState } from '@sandook/core/testing';
import { SdkError } from '@sandook/sdk';
import { Button } from '@sandook/ui';
import { SlidersHorizontal, X } from 'lucide-react';
import { useState } from 'react';
import type { ShellHooksController } from '../shell-hooks';

export function DevPanel({
  fakeCore,
  hooksController,
}: {
  fakeCore: FakeCore;
  hooksController: ShellHooksController;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<
    Omit<FakeState, 'sync' | 'models' | 'downloadMs' | 'pages' | 'pageMs'>
  >({
    empty: false,
    loading: false,
    error: undefined,
    persistence: 'persisted',
    installAllowed: false,
    conflicts: false,
    many: false,
  });

  const patch = (next: Partial<FakeState>) => {
    setState((prev) => ({ ...prev, ...next }));
    fakeCore.set(next);
  };

  const triggerChooseAction = async () => {
    const result = await hooksController.hooks.chooseAction({
      from: 'tally',
      items: [{ kind: 'text', mime: 'text/plain', text: 'Monsoon checklist from Tally' }],
      choices: [
        {
          app: 'journal',
          appName: 'Journal',
          action: { id: 'create', title: 'New entry from text', accepts: ['text/plain'] },
        },
      ],
    });
    if (!result) return;
    let done = 0;
    const total = 4;
    const timer = window.setInterval(() => {
      if (result.signal?.aborted) {
        window.clearInterval(timer);
        result.onSettled?.(new SdkError('cancelled'));
        return;
      }
      done += 1;
      result.onProgress?.(done, total);
      if (done >= total) {
        window.clearInterval(timer);
        result.onSettled?.();
      }
    }, 500);
  };

  const triggerPickFiles = async () => {
    await hooksController.hooks.pickFiles({
      app: 'journal',
      accept: ['application/pdf', 'image/*'],
      multiple: true,
    });
  };

  const triggerSaveFile = async () => {
    await hooksController.hooks.saveFile({
      name: 'monsoon-packing-list.md',
      data: new Blob(['# Monsoon packing list\n\nUmbrella, boots, dry bag.'], {
        type: 'text/markdown',
      }),
    });
  };

  const triggerQuota = async () => {
    await hooksController.hooks.allowMoreStorage({
      app: 'https://plugins.example.com/reading-list/manifest.json',
      usedBytes: 104 * 1024 * 1024,
    });
  };

  const triggerModel = async () => {
    const signal = new AbortController().signal;
    await hooksController.hooks.needModel({ app: 'journal', task: 'ocr', signal });
  };

  return (
    <div className="fixed bottom-3 right-3 z-50">
      {!open ? (
        <Button
          size="sm"
          variant="secondary"
          aria-label="Open dev core controls"
          onClick={() => setOpen(true)}
          className="font-mono text-xs"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          Dev core
        </Button>
      ) : (
        <div
          role="region"
          aria-label="Dev core controls"
          className="w-72 rounded-lg border border-border bg-card p-3.5 shadow-[var(--sandook-shadow-md)]"
        >
          <div className="flex items-center justify-between border-b border-border pb-2">
            <span className="font-mono text-xs font-medium text-foreground">Fake core state</span>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              aria-label="Close dev controls"
              onClick={() => setOpen(false)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="flex flex-col gap-2 pt-2.5 text-xs">
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant={state.empty ? 'default' : 'outline'}
                onClick={() => patch({ empty: !state.empty })}
              >
                Empty
              </Button>
              <Button
                size="sm"
                variant={state.loading ? 'default' : 'outline'}
                onClick={() => patch({ loading: !state.loading })}
              >
                Loading
              </Button>
              <Button
                size="sm"
                variant={state.error ? 'destructive' : 'outline'}
                onClick={() =>
                  patch({
                    error: state.error
                      ? undefined
                      : new SdkError('internal', 'Simulated core error.'),
                  })
                }
              >
                Error
              </Button>
              <Button
                size="sm"
                variant={state.persistence === 'not-persisted' ? 'default' : 'outline'}
                onClick={() =>
                  patch({
                    persistence:
                      state.persistence === 'not-persisted' ? 'persisted' : 'not-persisted',
                  })
                }
              >
                Not persisted
              </Button>
              <Button
                size="sm"
                variant={state.conflicts ? 'default' : 'outline'}
                onClick={() => patch({ conflicts: !state.conflicts })}
              >
                Conflicts
              </Button>
              <Button
                size="sm"
                variant={state.many ? 'default' : 'outline'}
                onClick={() => patch({ many: !state.many })}
              >
                Many apps
              </Button>
              <Button
                size="sm"
                variant={state.installAllowed ? 'default' : 'outline'}
                onClick={() => patch({ installAllowed: !state.installAllowed })}
              >
                Plugins on
              </Button>
            </div>

            <div className="border-t border-border pt-2">
              <p className="pb-1.5 font-mono text-[11px] text-muted-foreground">Test shell hooks</p>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => void triggerChooseAction()}>
                  Send to
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void triggerPickFiles()}>
                  Pick files
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void triggerSaveFile()}>
                  Save file
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void triggerQuota()}>
                  Quota
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void triggerModel()}>
                  Model
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
