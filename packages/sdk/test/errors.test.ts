import { describe, expect, it } from 'vitest';
import { fromWireError, SdkError, toWireError } from '../src/index.js';

describe('SdkError', () => {
  it('is recognised when it comes from another copy of the SDK', () => {
    const other = Object.assign(new Error('gone'), { name: 'SdkError', code: 'not-found' });
    expect(other).toBeInstanceOf(SdkError);
    expect(new Error('gone')).not.toBeInstanceOf(SdkError);
    expect({ name: 'SdkError', code: 'nope' }).not.toBeInstanceOf(SdkError);
  });
});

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
