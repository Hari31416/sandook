// The import and storage boundaries from "Rules for the code" in docs/milestone-1.md.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scope = '@sandook/';

// Every folder in packages/<name> is published in the workspace as @sandook/<name>.
const libraries = new Set(readdirSync(path.join(root, 'packages')));

// The one shell module that may name other apps, to hand them to core. Code stays lazy.
const appRegistry = 'apps/shell/src/internal-apps.ts';

/** @param {string} file */
function locate(file) {
  const [group, name, folder] = path.relative(root, file).split(path.sep);
  return { group, name, folder };
}

/** @param {{ group?: string | undefined, name?: string | undefined }} from */
function allowedForApp(from) {
  return ['sdk', 'ui', from.name, ...(from.name === 'shell' ? ['core'] : [])];
}

/**
 * @param {string} file the importing file
 * @param {string} specifier
 * @param {boolean} lazy true for import() and type-only imports, which load no code up front
 * @returns {string | undefined} why the import is refused
 */
function refusal(file, specifier, lazy) {
  const from = locate(file);
  if (/^dexie($|[-/])/.test(specifier)) {
    return from.group === 'packages' && from.name === 'core'
      ? undefined
      : 'Only packages/core may use dexie.';
  }
  if (
    /^@?trystero($|[-/])/.test(specifier) &&
    !(from.group === 'packages' && from.name === 'sync')
  ) {
    return 'Only packages/sync may use Trystero.';
  }
  if (
    /^(@llamaindex\/liteparse-wasm|tesseract\.js(-core)?)($|\/)/.test(specifier) &&
    !(from.group === 'packages' && from.name === 'ai')
  ) {
    return 'Only packages/ai may use the OCR libraries.';
  }
  if (from.group === 'packages' && from.name === 'core' && /^react(-dom)?($|\/)/.test(specifier)) {
    return 'packages/core has no React.';
  }

  /** @type {{ group?: string | undefined, name?: string | undefined }} */
  let target;
  if (specifier.startsWith('.')) {
    target = locate(path.resolve(path.dirname(file), specifier));
  } else if (specifier.startsWith(scope)) {
    const name = specifier.slice(scope.length).split('/')[0] ?? '';
    target = { group: libraries.has(name) || name === 'ui' ? 'packages' : 'apps', name };
  } else {
    return undefined;
  }

  if (from.group === 'packages') {
    if (target.group === 'packages' && target.name === 'core') {
      if (from.name === 'sync') {
        return 'packages/sync has no storage. Core implements its SyncStore.';
      }
      if (from.name === 'ai') return 'packages/ai has no storage. Core hands it the model files.';
    }
    return target.group === 'apps' || target.group === 'plugins'
      ? 'packages/ must not import from apps/ or plugins/.'
      : undefined;
  }
  if (from.group !== 'apps' && from.group !== 'plugins') return undefined;
  if (allowedForApp(from).includes(target.name)) return undefined;
  // Tests run an app against the in-memory core, not a copy of it.
  if (specifier === `${scope}core/testing` && locate(file).folder === 'test') return undefined;

  const registering =
    path.relative(root, file).split(path.sep).join('/') === appRegistry && target.group === 'apps';
  if (registering && (lazy || /\/(manifest\.json|icon\.svg)$/.test(specifier))) return undefined;
  if (registering) return 'Load app code with import(), so opening the shell does not download it.';

  return `Apps and plugins may import only ${scope}sdk and ${scope}ui from the workspace (the shell also ${scope}core).`;
}

/** @type {import('eslint').Rule.RuleModule} */
const imports = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    /**
     * @param {any} source
     * @param {boolean} lazy
     */
    function check(source, lazy) {
      if (typeof source?.value !== 'string') return;
      const message = refusal(context.filename, source.value, lazy);
      if (message) context.report({ node: source, message });
    }
    return {
      ImportDeclaration: (/** @type {any} */ node) =>
        check(node.source, node.importKind === 'type'),
      ExportNamedDeclaration: (/** @type {any} */ node) => check(node.source, false),
      ExportAllDeclaration: (node) => check(node.source, false),
      ImportExpression: (node) => check(node.source, true),
      TSImportType: (/** @type {any} */ node) =>
        check(node.source ?? node.argument?.literal ?? node.argument, true),
    };
  },
};

const storageMessage = 'Only packages/core may touch IndexedDB, OPFS and Web Locks.';
const networkMessage = 'Only packages/sync may open WebRTC connections.';
const globalObjects = ['window', 'self', 'globalThis'];

/**
 * @param {{ files?: string[], ignores?: string[], storage?: boolean, network?: boolean }} options
 * @returns {import('eslint').Linter.Config}
 */
function restricted({ files = ['{apps,packages,plugins}'], ignores, storage, network }) {
  const globals = [
    ...(storage ? [{ name: 'indexedDB', message: storageMessage }] : []),
    ...(network ? [{ name: 'RTCPeerConnection', message: networkMessage }] : []),
  ];
  const navigatorParts = storage ? ['storage', 'locks'] : [];
  return {
    files: files.map((folder) => `${folder}/**/*.{js,jsx,ts,tsx}`),
    ...(ignores && { ignores }),
    rules: {
      'no-restricted-globals': ['error', ...globals],
      'no-restricted-properties': [
        'error',
        ...globalObjects.flatMap((object) =>
          globals.map(({ name, message }) => ({ object, property: name, message })),
        ),
        ...navigatorParts.map((property) => ({
          object: 'navigator',
          property,
          message: storageMessage,
        })),
      ],
      'no-restricted-syntax': [
        'error',
        ...(storage
          ? [
              {
                selector:
                  'MemberExpression[object.property.name="navigator"][property.name=/^(storage|locks)$/]',
                message: storageMessage,
              },
            ]
          : []),
      ],
    },
  };
}

/** @type {import('eslint').Linter.Config[]} */
export const boundaries = [
  {
    files: ['{apps,packages,plugins}/**/*.{js,jsx,ts,tsx}'],
    plugins: { sandook: { rules: { imports } } },
    rules: { 'sandook/imports': 'error' },
  },
  // The options of one rule replace each other, so each folder gets its complete list once.
  restricted({ ignores: ['packages/core/**', 'packages/sync/**'], storage: true, network: true }),
  restricted({ files: ['packages/core'], network: true }),
  restricted({ files: ['packages/sync'], storage: true }),
];
