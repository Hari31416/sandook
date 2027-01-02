import { Lexer, type Token } from 'marked';

export const ATTACHMENT_SCHEME = 'attachment:';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export const MAX_MARKDOWN_DEPTH = 32;

/**
 * Allows only `http:`, `https:`, and `mailto:` URLs.
 * Rejects control characters, relative URLs, `javascript:`, `data:`, and malformed inputs.
 */
export function safeHref(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  // Reject ASCII control characters that some parsers strip inside schemes.
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!URL.canParse(trimmed)) return undefined;
  const parsed = new URL(trimmed);
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return undefined;
  return parsed.href;
}

export function parseAttachmentUrl(rawUrl: string): string | undefined {
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith(ATTACHMENT_SCHEME)) return undefined;
  const encoded = trimmed.slice(ATTACHMENT_SCHEME.length);
  if (!encoded) return undefined;
  try {
    const id = decodeURIComponent(encoded);
    return id || undefined;
  } catch {
    return undefined;
  }
}

export type ImageTarget =
  { kind: 'attachment'; fileId: string } | { kind: 'blocked'; rawUrl: string };

/**
 * Classifies Markdown image URLs so remote images are never fetched automatically.
 * Only `attachment:<id>` references resolve against local files stored in Sandook.
 */
export function classifyImageSrc(raw: string | undefined): ImageTarget {
  const trimmed = (raw ?? '').trim();
  const fileId = parseAttachmentUrl(trimmed);
  if (fileId) return { kind: 'attachment', fileId };
  return { kind: 'blocked', rawUrl: trimmed };
}

/**
 * Cheaply detects extreme blockquote or list nesting outside fenced code blocks so `marked`
 * never spends seconds or overflows the call stack.
 */
export function isExcessivelyNestedMarkdown(
  source: string,
  maxDepth = MAX_MARKDOWN_DEPTH,
): boolean {
  let fenceChar = '';
  let fenceLen = 0;
  let lineStart = 0;

  while (lineStart <= source.length) {
    const nextNewline = source.indexOf('\n', lineStart);
    const lineEnd = nextNewline === -1 ? source.length : nextNewline;
    const line = source.slice(lineStart, lineEnd);
    lineStart = nextNewline === -1 ? source.length + 1 : nextNewline + 1;

    // Check for fenced code block openings and closings (``` or ~~~).
    let i = 0;
    let indent = 0;
    while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
      indent += line[i] === '\t' ? 4 : 1;
      i += 1;
    }

    if (indent < 4) {
      const ch = line[i];
      if (ch === '`' || ch === '~') {
        let run = 0;
        while (i + run < line.length && line[i + run] === ch) run += 1;
        if (run >= 3) {
          if (!fenceChar) {
            fenceChar = ch;
            fenceLen = run;
            continue;
          }
          if (ch === fenceChar && run >= fenceLen) {
            const rest = line.slice(i + run).trim();
            if (!rest) {
              fenceChar = '';
              fenceLen = 0;
              continue;
            }
          }
        }
      }
    }

    if (fenceChar) continue;

    // Check blockquote nesting depth (`>` markers with optional spaces between).
    let quoteDepth = 0;
    let j = i;
    while (j < line.length) {
      if (line[j] === '>') {
        quoteDepth += 1;
        if (quoteDepth > maxDepth) return true;
        j += 1;
        while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j += 1;
      } else {
        break;
      }
    }

    // Check list indentation depth on list marker lines.
    if (indent >= maxDepth * 2) {
      const marker = line[i];
      if (marker === '-' || marker === '*' || marker === '+') {
        const after = line[i + 1];
        if (after === ' ' || after === '\t' || after === undefined) return true;
      } else if (marker !== undefined && marker >= '0' && marker <= '9') {
        let k = i;
        while (k < line.length && (line[k] ?? '') >= '0' && (line[k] ?? '') <= '9') k += 1;
        if (line[k] === '.' || line[k] === ')') {
          const after = line[k + 1];
          if (after === ' ' || after === '\t' || after === undefined) return true;
        }
      }
    }
  }

  return false;
}

export type ParseResult = { ok: true; tokens: Token[] } | { ok: false; reason: string };

/** Parses Markdown safely with a nesting pre-scan and try/catch so hostile input cannot crash UI. */
export function safeParseMarkdown(source: string): ParseResult {
  if (isExcessivelyNestedMarkdown(source)) {
    return {
      ok: false,
      reason: 'This text has deeply nested formatting. Showing plain text.',
    };
  }
  try {
    return { ok: true, tokens: Lexer.lex(source, { gfm: true, breaks: false }) };
  } catch {
    return {
      ok: false,
      reason: 'Could not format this text. Showing plain text.',
    };
  }
}
