import { describe, expect, it } from 'vitest';
import { fromWireError, SdkError, toWireError } from '../src/index.js';

describe('error wire form', () => {
  it('survives structured clone', () => {
    const wire = structuredClone(toWireError(new SdkError('stale', 'The record changed.')));
    const error = fromWireError(wire);
    expect(error).toBeInstanceOf(SdkError);
    expect([error.code, error.message]).toEqual(['stale', 'The record changed.']);
  });

  it.each([new Error('secret path'), new SdkError('internal', 'secret path'), 'secret path'])(
    'hides the text of unexpected errors: %s',
    (thrown) => {
      expect(toWireError(thrown)).toEqual({ code: 'internal', message: 'Something went wrong.' });
    },
  );

  it.each([undefined, null, 'x', {}, { code: 'nope', message: 'm' }, { code: 'denied' }])(
    'turns malformed input into an internal error: %j',
    (input) => {
      expect(fromWireError(input).code).toBe('internal');
    },
  );
});
