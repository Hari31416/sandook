import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { boundaries } from './eslint/boundaries.js';

export default defineConfig(
  globalIgnores(['**/dist/**', 'spikes/**']),
  js.configs.recommended,
  tseslint.configs.strict,
  prettier,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }] } },
  boundaries,
);
