import { describe, expect, it } from 'vitest';
import { classifyImageSrc, safeHref } from '../src/markdown';

describe('markdown safety', () => {
  it('allows only http, https, and mailto links', () => {
    expect(safeHref('https://example.com/path')).toBe('https://example.com/path');
    expect(safeHref('http://example.com')).toBe('http://example.com/');
    expect(safeHref('mailto:test@example.com')).toBe('mailto:test@example.com');
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('JAVASCRIPT:alert(1)')).toBeUndefined();
    expect(safeHref('java\tscript:alert(1)')).toBeUndefined();
    expect(safeHref('vbscript:msgbox(1)')).toBeUndefined();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(safeHref('//evil.example')).toBeUndefined();
    expect(safeHref('/relative')).toBeUndefined();
  });

  it('blocks remote and data images while allowing local attachments', () => {
    expect(classifyImageSrc('https://evil.example/pixel.png')).toEqual({
      kind: 'blocked',
      rawUrl: 'https://evil.example/pixel.png',
    });
    expect(classifyImageSrc('data:image/png;base64,AAAA')).toEqual({
      kind: 'blocked',
      rawUrl: 'data:image/png;base64,AAAA',
    });
    expect(classifyImageSrc('attachment:abc-123')).toEqual({
      kind: 'attachment',
      fileId: 'abc-123',
    });
  });
});
