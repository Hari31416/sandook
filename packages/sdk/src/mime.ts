/** Whether `mime` is covered by any accepted type, such as `text/plain` or `image/*`. */
export function matchesMime(accepts: readonly string[], mime: string): boolean {
  const [type, subtype] = essence(mime).split('/');
  if (!type || !subtype || subtype === '*') return false;
  return accepts.some((pattern) => {
    const wanted = essence(pattern);
    return wanted === `${type}/${subtype}` || wanted === `${type}/*`;
  });
}

function essence(mime: string): string {
  return (mime.split(';')[0] ?? '').trim().toLowerCase();
}
