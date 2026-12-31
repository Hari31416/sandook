import { createCore, type CreateCore } from '@sandook/core';
import { framePath } from 'virtual:sandook-frame';

export const createProductionCore: CreateCore = (options) =>
  createCore({ ...options, frameUrl: framePath });
