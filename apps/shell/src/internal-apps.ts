import type { InternalApp } from '@sandook/core';

/**
 * The only module in the shell allowed to name internal apps.
 * Add each app's manifest and lazy `import()` loaders here so opening the shell
 * never downloads any app's code.
 */
export const internalApps: InternalApp[] = [];
