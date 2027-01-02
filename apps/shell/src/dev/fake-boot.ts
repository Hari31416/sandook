import { createFakeCore, type FakeCore } from '@sandook/core/testing';
import type { ShellHooks } from '@sandook/core';
import type { ReactNode } from 'react';
import { createElement } from 'react';
import type { ShellHooksController } from '../shell-hooks';
import { DevPanel } from './dev-panel';

export async function createDevBoot(
  shellHooks: ShellHooks,
  hooksController: ShellHooksController,
): Promise<{ core: FakeCore; devOverlay: ReactNode }> {
  // Match real core default: installing plugins is off until the user turns it on.
  const core = createFakeCore({ installAllowed: false, downloadMs: 4000 }, shellHooks);
  return {
    core,
    devOverlay: createElement(DevPanel, { fakeCore: core, hooksController }),
  };
}
