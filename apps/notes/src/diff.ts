export type DiffKind = 'same' | 'added' | 'removed';

export interface DiffLine {
  kind: DiffKind;
  text: string;
}

const MAX_LCS_CELLS = 250_000;

function splitLines(text: string): string[] {
  if (text === '') return [];
  return text.split(/\r?\n/);
}

/**
 * Computes a readable line diff from `before` to `after`.
 * Falls back to common prefix/suffix comparison for very large notes so the UI stays responsive.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const head: DiffLine[] = a.slice(0, prefix).map((text) => ({ kind: 'same', text }));
  const tail: DiffLine[] = a.slice(a.length - suffix).map((text) => ({ kind: 'same', text }));

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length === 0 && midB.length === 0) return head;

  if (midA.length === 0) {
    return [...head, ...midB.map((text): DiffLine => ({ kind: 'added', text })), ...tail];
  }
  if (midB.length === 0) {
    return [...head, ...midA.map((text): DiffLine => ({ kind: 'removed', text })), ...tail];
  }

  if (midA.length * midB.length > MAX_LCS_CELLS) {
    return [
      ...head,
      ...midA.map((text): DiffLine => ({ kind: 'removed', text })),
      ...midB.map((text): DiffLine => ({ kind: 'added', text })),
      ...tail,
    ];
  }

  const m = midA.length;
  const n = midB.length;
  const width = n + 1;
  const table = new Int32Array((m + 1) * width);

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (midA[i] === midB[j]) {
        table[i * width + j] = (table[(i + 1) * width + (j + 1)] ?? 0) + 1;
      } else {
        const down = table[(i + 1) * width + j] ?? 0;
        const right = table[i * width + (j + 1)] ?? 0;
        table[i * width + j] = down >= right ? down : right;
      }
    }
  }

  const middle: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (midA[i] === midB[j]) {
      middle.push({ kind: 'same', text: midA[i] ?? '' });
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + (j + 1)] ?? 0)) {
      middle.push({ kind: 'removed', text: midA[i] ?? '' });
      i += 1;
    } else {
      middle.push({ kind: 'added', text: midB[j] ?? '' });
      j += 1;
    }
  }
  while (i < m) {
    middle.push({ kind: 'removed', text: midA[i] ?? '' });
    i += 1;
  }
  while (j < n) {
    middle.push({ kind: 'added', text: midB[j] ?? '' });
    j += 1;
  }

  return [...head, ...middle, ...tail];
}

export function combineVersions(texts: readonly string[]): string {
  const unique: string[] = [];
  for (const text of texts) {
    if (!unique.includes(text)) unique.push(text);
  }
  return unique.join('\n\n');
}
