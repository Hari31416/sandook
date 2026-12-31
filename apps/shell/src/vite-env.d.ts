/// <reference types="vite/client" />

declare module 'virtual:sandook-dev-boot' {
  import type { FakeCore } from '@sandook/core/testing';
  import type { ShellHooks } from '@sandook/core';
  import type { ReactNode } from 'react';
  import type { ShellHooksController } from './shell-hooks';

  export const createDevBoot:
    | ((
        shellHooks: ShellHooks,
        hooksController: ShellHooksController,
      ) => Promise<{ core: FakeCore; devOverlay: ReactNode }>)
    | undefined;
}

declare module 'virtual:sandook-frame' {
  /** Where the plugin frame is served, see `sandook-frame.ts`. */
  export const framePath: string;
}
