// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MarkdownView, type AttachmentEntry } from '../src/markdown-view';

afterEach(cleanup);

describe('MarkdownView security and attachments', () => {
  it('shows raw HTML as literal text and never renders dangerous HTML, links, or remote images', () => {
    const hostile = [
      '<script>window.__xss = true</script>',
      '<img src="https://evil.example/x.png" onerror="window.__xss = true" />',
      '<svg onload="window.__xss = true"></svg>',
      '<a href="javascript:alert(1)">Raw link</a>',
      '[bad js](javascript:alert(1))',
      '[bad data](data:text/html,<script>alert(1)</script>)',
      '[bad vb](vbscript:msgbox(1))',
      '[bad ctrl](java\tscript:alert(1))',
      '![tracking pixel](https://evil.example/pixel.png)',
      '![data img](data:image/png;base64,AAAA)',
      '[good https](https://example.com)',
      '[good mail](mailto:person@example.com)',
    ].join('\n\n');

    const { container } = render(<MarkdownView source={hostile} attachments={new Map()} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('img')).toBeNull();

    // Raw HTML is visible as literal text, never parsed into DOM elements.
    expect(container.textContent).toContain('<script>window.__xss = true</script>');
    expect(container.textContent).toContain('<a href="javascript:alert(1)">Raw link</a>');

    const links = Array.from(container.querySelectorAll('a'));
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', 'https://example.com/');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(links[1]).toHaveAttribute('href', 'mailto:person@example.com');
    expect(links[1]).toHaveAttribute('rel', 'noopener noreferrer');

    expect(screen.getByText('bad js')).toBeInTheDocument();
    expect(screen.getByText('Remote image not loaded: tracking pixel')).toBeInTheDocument();
    expect(screen.getByText('Remote image not loaded: data img')).toBeInTheDocument();
  });

  it('renders deeply nested markdown without crashing', () => {
    const deepQuotes = `${'> '.repeat(80)}deep text`;
    const { container } = render(<MarkdownView source={deepQuotes} attachments={new Map()} />);
    expect(container.textContent).toContain('deep text');
  });

  it('falls back to plain text on extreme quote and list nesting without throwing', () => {
    const extremeQuotes = `${'>'.repeat(20_000)}x`;
    const res1 = render(<MarkdownView source={extremeQuotes} attachments={new Map()} />);
    expect(res1.getByText(/deeply nested formatting/i)).toBeInTheDocument();
    expect(res1.container.textContent).toContain('x');
    res1.unmount();

    const nestedList = Array.from({ length: 1500 }, (_, i) => `${'  '.repeat(i)}- item ${i}`).join(
      '\n',
    );
    const start = Date.now();
    const res2 = render(<MarkdownView source={nestedList} attachments={new Map()} />);
    expect(Date.now() - start).toBeLessThan(1000);
    expect(res2.getByText(/deeply nested formatting/i)).toBeInTheDocument();
    expect(res2.container.textContent).toContain('item 1499');
  });

  it('still renders fenced code blocks with deep indentation and many > characters', () => {
    const source = [
      '```txt',
      `${'    '.repeat(40)}deeply indented code`,
      `${'>'.repeat(100)} quoted code`,
      '```',
    ].join('\n');
    const { container } = render(<MarkdownView source={source} attachments={new Map()} />);
    expect(container.querySelector('pre code')).not.toBeNull();
    expect(container.textContent).toContain('deeply indented code');
  });

  it('renders local attachment images and shows plain placeholders without em dashes', () => {
    const attachments = new Map<string, AttachmentEntry>([
      [
        'img-here',
        {
          id: 'img-here',
          name: 'sketch.png',
          mime: 'image/png',
          size: 42,
          here: true,
          url: 'blob:local-sketch',
        },
      ],
      [
        'img-remote',
        {
          id: 'img-remote',
          name: 'photo.jpg',
          mime: 'image/jpeg',
          size: 100,
          here: false,
        },
      ],
    ]);

    const { container } = render(
      <MarkdownView
        source={
          '![Sketch](attachment:img-here)\n\n![Photo](attachment:img-remote)\n\n![Gone](attachment:missing)'
        }
        attachments={attachments}
      />,
    );

    const img = screen.getByRole('img', { name: 'Sketch' });
    expect(img).toHaveAttribute('src', 'blob:local-sketch');
    expect(screen.getByText('Photo (not on this device yet)')).toBeInTheDocument();
    expect(screen.getByText('Gone (attachment unavailable)')).toBeInTheDocument();
    expect(container.textContent).not.toContain('—');
  });
});
