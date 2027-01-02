import type { Token, Tokens } from 'marked';
import { Component, type ReactNode } from 'react';
import { classifyImageSrc, MAX_MARKDOWN_DEPTH, safeHref, safeParseMarkdown } from './markdown';

export interface AttachmentEntry {
  id: string;
  name: string;
  mime: string;
  size: number;
  here: boolean;
  url?: string;
  missing?: boolean;
  error?: string;
}

interface RenderContext {
  attachments: ReadonlyMap<string, AttachmentEntry>;
}

function renderLiteralRaw(token: Token, key: number): ReactNode {
  const raw = 'raw' in token && typeof token.raw === 'string' ? token.raw : '';
  return raw ? <span key={key}>{raw}</span> : null;
}

function renderInline(
  tokens: readonly Token[] | undefined,
  ctx: RenderContext,
  depth: number,
): ReactNode[] {
  if (!tokens) return [];
  return tokens.map((token, index) => renderInlineToken(token, index, ctx, depth));
}

function renderInlineToken(
  token: Token,
  key: number,
  ctx: RenderContext,
  depth: number,
): ReactNode {
  if (depth > MAX_MARKDOWN_DEPTH) {
    return renderLiteralRaw(token, key);
  }
  switch (token.type) {
    case 'text': {
      const t = token as Tokens.Text;
      if (t.tokens && t.tokens.length > 0) {
        return <span key={key}>{renderInline(t.tokens, ctx, depth + 1)}</span>;
      }
      return t.text;
    }
    case 'escape':
      return (token as Tokens.Escape).text;
    case 'strong':
      return (
        <strong key={key} className="font-semibold text-foreground">
          {renderInline((token as Tokens.Strong).tokens, ctx, depth + 1)}
        </strong>
      );
    case 'em':
      return (
        <em key={key} className="italic">
          {renderInline((token as Tokens.Em).tokens, ctx, depth + 1)}
        </em>
      );
    case 'del':
      return (
        <del key={key} className="line-through opacity-75">
          {renderInline((token as Tokens.Del).tokens, ctx, depth + 1)}
        </del>
      );
    case 'codespan':
      return (
        <code
          key={key}
          className="rounded-sm border border-border bg-muted px-1 py-0.5 font-mono text-[0.88em] text-foreground"
        >
          {(token as Tokens.Codespan).text}
        </code>
      );
    case 'br':
      return <br key={key} />;
    case 'link': {
      const link = token as Tokens.Link;
      const href = safeHref(link.href);
      const children = renderInline(link.tokens, ctx, depth + 1);
      if (!href) {
        return <span key={key}>{children}</span>;
      }
      return (
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={link.title ?? undefined}
          className="text-primary underline decoration-primary/50 underline-offset-2 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        >
          {children}
        </a>
      );
    }
    case 'image': {
      const img = token as Tokens.Image;
      const target = classifyImageSrc(img.href);
      if (target.kind === 'attachment') {
        const entry = ctx.attachments.get(target.fileId);
        if (entry && entry.here && entry.url) {
          return (
            <img
              key={key}
              src={entry.url}
              alt={img.text || entry.name}
              title={img.title ?? undefined}
              className="my-2 block max-h-[28rem] max-w-full rounded-sm border border-border bg-muted object-contain"
            />
          );
        }
        if (entry && !entry.here) {
          return (
            <span
              key={key}
              className="my-2 inline-flex items-center rounded-sm border border-border bg-muted px-2.5 py-1.5 text-xs text-muted-foreground"
            >
              {img.text ? `${img.text} (not on this device yet)` : 'Image not on this device yet'}
            </span>
          );
        }
        return (
          <span
            key={key}
            className="my-2 inline-flex items-center rounded-sm border border-border bg-muted px-2.5 py-1.5 text-xs text-muted-foreground"
          >
            {img.text ? `${img.text} (attachment unavailable)` : 'Attachment unavailable'}
          </span>
        );
      }
      return (
        <span
          key={key}
          data-blocked-image="true"
          className="my-2 inline-flex items-center rounded-sm border border-border bg-muted px-2.5 py-1.5 text-xs text-muted-foreground"
        >
          {img.text ? `Remote image not loaded: ${img.text}` : 'Remote image not loaded'}
        </span>
      );
    }
    case 'html':
      // Raw HTML is untrusted: show literally as text and never render as HTML.
      return (
        <span key={key} className="font-mono text-[0.92em] text-muted-foreground">
          {(token as Tokens.HTML).raw}
        </span>
      );
    default:
      return 'text' in token && typeof token.text === 'string' ? token.text : null;
  }
}

function renderHeading(
  token: Tokens.Heading,
  key: number,
  ctx: RenderContext,
  depth: number,
): ReactNode {
  const children = renderInline(token.tokens, ctx, depth + 1);
  switch (token.depth) {
    case 1:
      return (
        <h2 key={key} className="mt-6 mb-2 text-2xl font-semibold tracking-tight text-foreground">
          {children}
        </h2>
      );
    case 2:
      return (
        <h3 key={key} className="mt-5 mb-2 text-xl font-semibold tracking-tight text-foreground">
          {children}
        </h3>
      );
    case 3:
      return (
        <h4 key={key} className="mt-4 mb-1.5 text-lg font-semibold text-foreground">
          {children}
        </h4>
      );
    default:
      return (
        <h5 key={key} className="mt-3 mb-1 text-base font-semibold text-foreground">
          {children}
        </h5>
      );
  }
}

function renderBlocks(tokens: readonly Token[], ctx: RenderContext, depth: number): ReactNode[] {
  return tokens.map((token, index) => renderBlockToken(token, index, ctx, depth));
}

function renderBlockToken(token: Token, key: number, ctx: RenderContext, depth: number): ReactNode {
  if (depth > MAX_MARKDOWN_DEPTH) {
    return (
      <pre
        key={key}
        className="my-2 whitespace-pre-wrap break-words rounded-sm border border-border bg-muted px-3 py-2 font-mono text-[13px] text-foreground"
      >
        {'raw' in token && typeof token.raw === 'string' ? token.raw : ''}
      </pre>
    );
  }
  switch (token.type) {
    case 'space':
      return null;
    case 'heading':
      return renderHeading(token as Tokens.Heading, key, ctx, depth);
    case 'paragraph':
      return (
        <p key={key} className="my-2.5 leading-relaxed text-foreground">
          {renderInline((token as Tokens.Paragraph).tokens, ctx, depth + 1)}
        </p>
      );
    case 'text': {
      const t = token as Tokens.Text;
      if (t.tokens && t.tokens.length > 0) {
        return <span key={key}>{renderInline(t.tokens, ctx, depth + 1)}</span>;
      }
      return t.text;
    }
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="my-3 rounded-r-sm border-l-3 border-primary/65 bg-primary-soft/35 py-1.5 pl-4 pr-3 text-muted-foreground"
        >
          {renderBlocks((token as Tokens.Blockquote).tokens, ctx, depth + 1)}
        </blockquote>
      );
    case 'code': {
      const code = token as Tokens.Code;
      return (
        <pre
          key={key}
          className="my-3 overflow-x-auto rounded-md border border-border bg-muted/85 p-3.5 font-mono text-[13px] leading-relaxed text-foreground"
        >
          <code data-lang={code.lang || undefined}>{code.text}</code>
        </pre>
      );
    }
    case 'list': {
      const list = token as Tokens.List;
      const items = list.items.map((item, idx) => (
        <li
          key={idx}
          className={
            item.task
              ? '-ml-5 list-none leading-relaxed text-foreground'
              : 'leading-relaxed text-foreground'
          }
        >
          {item.task ? (
            <span className="inline-flex items-start gap-2">
              <input
                type="checkbox"
                checked={Boolean(item.checked)}
                disabled
                readOnly
                aria-label={item.checked ? 'Completed item' : 'Incomplete item'}
                className="mt-1 h-3.5 w-3.5 shrink-0 accent-primary"
              />
              <span className="min-w-0 flex-1">{renderBlocks(item.tokens, ctx, depth + 1)}</span>
            </span>
          ) : (
            renderBlocks(item.tokens, ctx, depth + 1)
          )}
        </li>
      ));
      if (list.ordered) {
        return (
          <ol
            key={key}
            start={typeof list.start === 'number' ? list.start : undefined}
            className="my-2.5 flex list-decimal flex-col gap-1 pl-6"
          >
            {items}
          </ol>
        );
      }
      return (
        <ul key={key} className="my-2.5 flex list-disc flex-col gap-1 pl-6">
          {items}
        </ul>
      );
    }
    case 'hr':
      return <hr key={key} className="my-5 border-border" />;
    case 'table': {
      const table = token as Tokens.Table;
      return (
        <div key={key} className="my-3 overflow-x-auto">
          <table className="w-full border-collapse border border-border text-sm">
            <thead>
              <tr className="bg-muted">
                {table.header.map((cell, idx) => (
                  <th
                    key={idx}
                    style={{ textAlign: table.align[idx] ?? 'left' }}
                    className="border border-border px-3 py-1.5 font-semibold text-foreground"
                  >
                    {renderInline(cell.tokens, ctx, depth + 1)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, rowIdx) => (
                <tr key={rowIdx}>
                  {row.map((cell, cellIdx) => (
                    <td
                      key={cellIdx}
                      style={{ textAlign: table.align[cellIdx] ?? 'left' }}
                      className="border border-border px-3 py-1.5 text-foreground"
                    >
                      {renderInline(cell.tokens, ctx, depth + 1)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'html':
      // Raw HTML is untrusted: show literally as text and never render as HTML.
      return (
        <pre
          key={key}
          className="my-2.5 whitespace-pre-wrap break-words rounded-sm border border-border bg-muted px-3 py-2 font-mono text-[13px] text-muted-foreground"
        >
          {(token as Tokens.HTML).raw}
        </pre>
      );
    default:
      return null;
  }
}

interface BoundaryProps {
  source: string;
  children: ReactNode;
}

interface BoundaryState {
  failed: boolean;
}

export class MarkdownErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override componentDidCatch(): void {
    // Fallback renders the source as plain text.
  }

  override componentDidUpdate(prevProps: BoundaryProps): void {
    if (this.state.failed && prevProps.source !== this.props.source) {
      this.setState({ failed: false });
    }
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="flex flex-col gap-2">
          <p role="alert" className="text-xs text-muted-foreground">
            Could not format this text. Showing plain text.
          </p>
          <pre className="whitespace-pre-wrap break-words rounded-sm border border-border bg-muted p-3 font-mono text-[13px] text-foreground">
            {this.props.source}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const NO_ATTACHMENTS: ReadonlyMap<string, AttachmentEntry> = new Map();

/** Renders untrusted Markdown. HTML shows as text, and no image is fetched. */
export function MarkdownView({
  source,
  attachments = NO_ATTACHMENTS,
}: {
  source: string;
  /** What `attachment:<id>` images show. */
  attachments?: ReadonlyMap<string, AttachmentEntry>;
}) {
  if (!source.trim()) {
    return <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>;
  }
  const parsed = safeParseMarkdown(source);
  if (!parsed.ok) {
    return (
      <div className="flex flex-col gap-2">
        <p role="status" className="text-xs text-muted-foreground">
          {parsed.reason}
        </p>
        <pre className="whitespace-pre-wrap break-words rounded-sm border border-border bg-muted p-3 font-mono text-[13px] text-foreground">
          {source}
        </pre>
      </div>
    );
  }
  return (
    <MarkdownErrorBoundary source={source}>
      <div className="min-w-0 break-words text-lg leading-[1.65] [&>*:first-child]:mt-0">
        {renderBlocks(parsed.tokens, { attachments }, 0)}
      </div>
    </MarkdownErrorBoundary>
  );
}
