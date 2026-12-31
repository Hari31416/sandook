// Serves the plugin frame and its probes with their headers, and puts the host headers on the app, in
// dev, preview and build. The data comes from core. Import `framePath` from `virtual:sandook-frame`.
import type * as Build from '@sandook/core/plugins/build';
import { fileURLToPath } from 'node:url';
import { runnerImport, type Connect, type Plugin } from 'vite';

type FrameFiles = Build.FrameFiles;

// Not a plain import: Vite loads a package named in its config with Node alone, which cannot follow
// core's ".js" specifiers to ".ts" files.
async function loadBuild(): Promise<typeof Build> {
  // Resolved from the shell, wherever the build was started.
  const root = fileURLToPath(new URL('.', import.meta.url));
  return (await runnerImport<typeof Build>('@sandook/core/plugins/build', { root })).module;
}

const virtualId = 'virtual:sandook-frame';
const resolvedVirtualId = `\0${virtualId}`;

function serve({ files, hostHeaders }: FrameFiles, built: boolean): Connect.NextHandleFunction {
  return (request, response, next) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    const found = files.find((file) => file.path === path);
    for (const [name, value] of Object.entries(found?.headers ?? hostHeaders)) {
      response.setHeader(name, value);
    }
    if (!found) return next();
    if (!built) return void response.end(found.body);
    // Preview serves what the build wrote.
    request.url = `/${found.file}`;
    next();
  };
}

export function sandookFrame(): Plugin {
  let frame: FrameFiles;
  let headers = '';
  return {
    name: 'sandook-frame',
    async config() {
      const { buildFrameFiles, headersFile } = await loadBuild();
      frame = await buildFrameFiles();
      headers = headersFile(frame);
    },
    resolveId: (id) => (id === virtualId ? resolvedVirtualId : undefined),
    load: (id) =>
      id === resolvedVirtualId
        ? `export const framePath = ${JSON.stringify(frame.framePath)};`
        : undefined,
    configureServer(server) {
      server.middlewares.use(serve(frame, false));
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve(frame, true));
    },
    generateBundle() {
      for (const { file, body } of frame.files) {
        this.emitFile({ type: 'asset', fileName: file, source: body });
      }
      this.emitFile({ type: 'asset', fileName: '_headers', source: headers });
    },
  };
}
