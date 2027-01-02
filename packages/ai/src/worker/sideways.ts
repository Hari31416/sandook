// Tells from the boxes of the text whether a page lies on its side.

interface Box {
  text: string;
  x: number;
  width: number;
  height: number;
}

/**
 * The angle LiteParse needs to make the page upright, or 0. The boxes are in the order in which the
 * text is read.
 */
export function sidewaysBy(boxes: Box[] = []): 0 | 90 | 270 {
  // One or two letters are often taller than wide on an upright page too.
  const long = boxes.filter(({ text }) => text.trim().length > 2);
  const tall = long.filter(({ width, height }) => height > width);
  if (tall.length <= long.length / 2) return 0;
  // Each line is beside the one before it. Smaller steps are within a line.
  let steps = 0;
  tall.slice(1).forEach((box, at) => {
    const before = tall[at] as Box;
    const step = box.x - before.x;
    if (Math.abs(step) > before.width / 2) steps += Math.sign(step);
  });
  return steps > 0 ? 270 : 90;
}
