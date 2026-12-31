import type { Core } from '@sandook/core';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createDevBoot } from 'virtual:sandook-dev-boot';
import { ShellApp } from './components/shell-app';
import { createProductionCore } from './create-core';
import { errorMessage } from './format';
import { internalApps } from './internal-apps';
import { createBrowserRouter } from './routing';
import { createShellHooksController } from './shell-hooks';
import { createSidebarController } from './sidebar';
import './styles.css';
import { createThemeController } from './theme';

async function start() {
  const container = document.getElementById('root');
  if (!container) return;

  const router = createBrowserRouter();
  const theme = createThemeController();
  const sidebar = createSidebarController();
  const hooksController = createShellHooksController(router, theme);
  const root = createRoot(container);

  let core: Core;
  let devOverlay: ReactNode = null;

  try {
    if (createDevBoot) {
      const dev = await createDevBoot(hooksController.hooks, hooksController);
      core = dev.core;
      devOverlay = dev.devOverlay;
    } else {
      core = await createProductionCore({
        apps: internalApps,
        shell: hooksController.hooks,
      });
    }
  } catch (err) {
    root.render(
      <StrictMode>
        <div className="flex min-h-dvh items-center justify-center bg-background p-6 text-foreground">
          <div className="flex max-w-md flex-col gap-3 rounded-md border border-destructive/40 bg-destructive-soft p-5">
            <h1 className="font-serif text-2xl font-medium">Sandook could not start</h1>
            <p className="text-sm text-destructive">{errorMessage(err)}</p>
          </div>
        </div>
      </StrictMode>,
    );
    return;
  }

  root.render(
    <StrictMode>
      <ShellApp
        core={core}
        router={router}
        theme={theme}
        sidebar={sidebar}
        hooksController={hooksController}
      />
      {devOverlay}
    </StrictMode>,
  );
}

void start();
