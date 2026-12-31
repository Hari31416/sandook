// Data core keeps for itself, stored and merged like app records so sync and backup carry it.
import type { Collection } from '@sandook/sdk';
import type { Registration } from './context.js';

/** No app can have this key: an internal ID has no "@", and a plugin's key is a URL. */
export const CORE_APP = '@core';
export const FILES = 'files';

export const isCoreKey = (app: string): boolean => app.startsWith('@');

/** One record per file. Fields named `app:<key>` say which apps may reach it. */
const files: Collection = {
  version: 1,
  // Each app's access is its own field, so grants and removals for different apps both survive.
  merge: 'latest-per-field',
  schema: {
    type: 'object',
    required: ['name', 'mime', 'size', 'hash', 'createdAt'],
    properties: {
      name: { type: 'string', maxLength: 255 },
      mime: { type: 'string', maxLength: 127 },
      size: { type: 'integer', minimum: 0 },
      hash: { type: 'string', minLength: 64, maxLength: 64 },
      createdAt: { type: 'integer' },
      erased: { type: 'boolean' },
    },
    additionalProperties: { type: 'boolean' },
  },
};

export const coreRegistration: Registration = { name: 'Files', collections: { [FILES]: files } };
