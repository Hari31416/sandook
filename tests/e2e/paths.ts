const folder = (path: string) => decodeURIComponent(new URL(path, import.meta.url).pathname);

export const SHELL = folder('../../apps/shell/');
export const PLUGIN = folder('../../plugins/example/');
