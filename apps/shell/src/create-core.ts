import type { CreateCore } from '@sandook/core';
import { SdkError } from '@sandook/sdk';

/**
 * Single production wiring point for the core instance.
 * Replace this body with `createCore` from `@sandook/core` once piece 2/3 lands.
 */
export const createProductionCore: CreateCore = async () => {
  throw new SdkError(
    'unsupported',
    'The storage core is not connected in this production build yet.',
  );
};
