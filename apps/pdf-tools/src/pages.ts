/** Page indexes, from 0, for text such as "1-3, 5". A range may run backwards. */
export function parsePages(text: string, count: number): number[] {
  const parts = text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error('Enter the pages to take out, such as 1-3, 5.');
  return parts.flatMap((part) => {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!match) throw new Error(`"${part}" is not a page or a range such as 1-3.`);
    const from = Number(match[1]);
    const to = Number(match[2] ?? match[1]);
    // Checked before the list is made, so "1-999999999" cannot fill the memory.
    for (const page of [from, to]) {
      if (page < 1 || page > count) {
        throw new Error(`There is no page ${page}. This PDF has ${count}.`);
      }
    }
    const step = from <= to ? 1 : -1;
    return Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from - 1 + i * step);
  });
}
