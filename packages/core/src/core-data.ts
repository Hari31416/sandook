// Data core keeps for itself, stored and merged like app records so sync and backup carry it.
import type { Collection } from '@sandook/sdk';
import type { Registration } from './context.js';

/** No app can have this key: an internal ID has no "@", and a plugin's key is a URL. */
export const CORE_APP = '@core';
export const FILES = 'files';
/** The name of each device, by its ID. */
export const DEVICES = 'devices';
/** Addresses the user keeps beside the apps. */
export const WEBSITES = 'websites';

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

const devices: Collection = {
  version: 1,
  merge: 'latest',
  schema: {
    type: 'object',
    required: ['name'],
    properties: { name: { type: 'string', maxLength: 100 } },
  },
};

const websites: Collection = {
  version: 1,
  merge: 'latest',
  // `websites.ts` checks the values, also on the way out.
  schema: {
    type: 'object',
    required: ['name', 'url'],
    properties: {
      name: { type: 'string' },
      url: { type: 'string' },
      category: { type: 'string' },
      icon: { type: 'string' },
    },
  },
};

export const coreRegistration: Registration = {
  name: 'Files',
  collections: { [FILES]: files, [DEVICES]: devices, [WEBSITES]: websites },
};
