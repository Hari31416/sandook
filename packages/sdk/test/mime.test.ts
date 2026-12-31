import { describe, expect, it } from 'vitest';
import { matchesMime } from '../src/index.js';

describe('matchesMime', () => {
  it.each([
    [['text/plain'], 'text/plain'],
    [['text/plain'], 'TEXT/Plain; charset=utf-8'],
    [['application/pdf', 'image/*'], 'image/png'],
  ])('%j accepts %s', (accepts, mime) => {
    expect(matchesMime(accepts, mime)).toBe(true);
  });

  it.each([
    [['text/plain'], 'text/markdown'],
    [['image/*'], 'imagex/png'],
    [['image/*'], 'image/*'],
    [['image/*'], 'image'],
    [['image/*'], ''],
    [[], 'image/png'],
  ])('%j refuses %s', (accepts, mime) => {
    expect(matchesMime(accepts, mime)).toBe(false);
  });
});
