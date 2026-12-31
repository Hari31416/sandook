// The entry. Its default export becomes the global `sandookPlugin` the app looks for.
import { defineUi } from '@sandook/sdk';
import { screen } from './screen.js';

export default defineUi({ mount: screen });
