import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const shellRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

describe('shell production build', () => {
  it('excludes the fake core, dev panel, external fonts, and lazy views from the initial chunk', async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), 'sandook-shell-dist-'));
    try {
      await build({
        root: shellRoot,
        mode: 'production',
        logLevel: 'silent',
        build: {
          outDir,
          emptyOutDir: true,
        },
      });

      const files = walkFiles(outDir);
      const textFiles = files.filter((file) => /\.(js|mjs|css|html)$/.test(file));
      expect(textFiles.length).toBeGreaterThan(0);

      const forbidden = [
        'createFakeCore',
        'FAKE_PASSPHRASE',
        'Monsoon packing list',
        'Gas cylinders this year',
        'plugins.example.com/reading-list',
        'Fake core state',
        'DevPanel',
        'fonts.googleapis.com',
        'fonts.gstatic.com',
      ];

      for (const file of textFiles) {
        const content = readFileSync(file, 'utf8');
        for (const marker of forbidden) {
          expect(content, `found "${marker}" in ${path.basename(file)}`).not.toContain(marker);
        }
      }

      const indexHtml = readFileSync(path.join(outDir, 'index.html'), 'utf8');
      const externalUrls = (indexHtml.match(/https?:\/\/[^\s"'<>]+/g) ?? []).filter(
        (url) => url !== 'http://www.w3.org/2000/svg',
      );
      expect(externalUrls).toEqual([]);

      // Verify lazy views and dialogs are split out of the entry chunk.
      const jsFiles = files.filter((file) => file.endsWith('.js')).map((f) => path.basename(f));
      expect(jsFiles.some((name) => name.includes('settings-view'))).toBe(true);
      expect(jsFiles.some((name) => name.includes('attention-view'))).toBe(true);
      expect(jsFiles.some((name) => name.includes('command-palette'))).toBe(true);
      expect(jsFiles.some((name) => name.includes('dropped-files-dialog'))).toBe(true);
      expect(jsFiles.some((name) => name.includes('pick-files-dialog'))).toBe(true);

      const entryMatch = indexHtml.match(/assets\/(index-[^"]+\.js)/);
      expect(entryMatch).not.toBeNull();
      const entryContent = readFileSync(path.join(outDir, 'assets', entryMatch?.[1] ?? ''), 'utf8');
      expect(entryContent).not.toContain('Export encrypted backup');
      expect(entryContent).not.toContain('Allow installing plugins');
      expect(entryContent).not.toContain('Search apps and records...');
      expect(entryContent).not.toContain('DialogOverlay');
      expect(entryContent).not.toContain('data-radix-dialog');

      // The OCR code is a worker of its own, which nothing loads before the first job.
      const worker = jsFiles.find((name) => /^worker-/.test(name));
      expect(worker).toBeDefined();
      expect(indexHtml).not.toContain(worker);
      expect(entryContent).not.toContain('liteparse');
      // Cloudflare takes files up to 25 MB.
      for (const file of files) expect(statSync(file).size, file).toBeLessThan(25 * 1024 * 1024);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 30_000);
});
