export interface SelectionEdit {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

/** Wraps or unwraps the selected text with a Markdown delimiter such as `**` or `*`. */
export function wrapSelection(
  text: string,
  start: number,
  end: number,
  marker: string,
  placeholder: string,
): SelectionEdit {
  const before = text.slice(0, start);
  const selected = text.slice(start, end);
  const after = text.slice(end);
  const len = marker.length;

  // Toggle off when markers sit right outside the selection.
  if (before.endsWith(marker) && after.startsWith(marker)) {
    // Avoid mistaking `**` for `*` when toggling italic on bold text.
    const doubleOutside = marker === '*' && before.endsWith('**') && after.startsWith('**');
    const tripleOutside = marker === '*' && before.endsWith('***') && after.startsWith('***');
    if (!doubleOutside || tripleOutside) {
      return {
        text: `${before.slice(0, -len)}${selected}${after.slice(len)}`,
        selectionStart: start - len,
        selectionEnd: end - len,
      };
    }
  }

  // Toggle off when the selection itself is already wrapped.
  if (selected.length >= len * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const inner = selected.slice(len, -len);
    return {
      text: `${before}${inner}${after}`,
      selectionStart: start,
      selectionEnd: start + inner.length,
    };
  }

  const content = selected || placeholder;
  return {
    text: `${before}${marker}${content}${marker}${after}`,
    selectionStart: start + len,
    selectionEnd: start + len + content.length,
  };
}

export function insertTextAtCursor(
  text: string,
  start: number,
  end: number,
  snippet: string,
): SelectionEdit {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
  const needsTrailingNewline = after.length > 0 && !after.startsWith('\n');
  const inserted = `${needsLeadingNewline ? '\n' : ''}${snippet}${needsTrailingNewline ? '\n' : ''}`;
  const cursor = before.length + inserted.length;
  return {
    text: `${before}${inserted}${after}`,
    selectionStart: cursor,
    selectionEnd: cursor,
  };
}
