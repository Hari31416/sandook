import { describe, expect, it } from 'vitest';
import { buildFrameFiles, headersFile } from '../../src/plugins/frame/build.js';
import { hostHeaders, probeUrls } from '../../src/plugins/headers.js';

describe('what a deployment serves', () => {
  it('names the probes after the frame', () => {
    expect(probeUrls('https://frames.example/sandook-frame-abc')).toEqual({
      probe: 'https://frames.example/sandook-probe-abc',
      control: 'https://frames.example/sandook-probe-control-abc',
    });
  });

  it('limits frames to this origin, or to the three documents on another site', () => {
    expect(hostHeaders()['Content-Security-Policy']).toBe("frame-src 'self'");
    expect(hostHeaders('https://f.example/sandook-frame-a')['Content-Security-Policy']).toBe(
      'frame-src https://f.example/sandook-frame-a https://f.example/sandook-probe-a https://f.example/sandook-probe-control-a',
    );
  });

  it('gives each document its own headers in _headers, with the host’s dropped first', async () => {
    const built = await buildFrameFiles();
    expect(built.framePath).toMatch(/^\/sandook-frame-[0-9a-f]{16}$/);
    expect((await buildFrameFiles()).framePath).toBe(built.framePath);

    const rules = headersFile(built).trimEnd().split('\n\n');
    expect(rules.map((rule) => rule.split('\n')[0])).toEqual([
      '/*',
      ...built.files.map((file) => file.path),
    ]);
    built.files.forEach((file, i) => {
      const lines = (rules[i + 1] ?? '').split('\n');
      for (const name of Object.keys(built.hostHeaders)) expect(lines).toContain(`  ! ${name}`);
      for (const [name, value] of Object.entries(file.headers)) {
        expect(lines).toContain(`  ${name}: ${value}`);
      }
    });
    // Cloudflare's limit for one line.
    expect(
      Math.max(
        ...headersFile(built)
          .split('\n')
          .map((line) => line.length),
      ),
    ).toBeLessThan(2000);
  });
});
