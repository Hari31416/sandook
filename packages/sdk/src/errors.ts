const codes = [
  'denied',
  'invalid',
  'not-found',
  'stale',
  'not-here',
  'quota',
  'cancelled',
  'unsupported',
  'network',
  'internal',
] as const;

export type SdkErrorCode = (typeof codes)[number];

export class SdkError extends Error {
  override readonly name = 'SdkError';
  readonly code: SdkErrorCode;

  constructor(code: SdkErrorCode, message: string = code) {
    super(message);
    this.code = code;
  }

  /** By shape, because a plugin bundles its own copy of this class. */
  static override [Symbol.hasInstance](value: unknown): boolean {
    if (typeof value !== 'object' || value === null) return false;
    const { name, code } = value as Record<string, unknown>;
    return name === 'SdkError' && codes.some((known) => known === code);
  }
}

/** How an error crosses a message channel. */
export interface WireError {
  code: SdkErrorCode;
  message: string;
}

const hidden = 'Something went wrong.';

/** Text from unexpected errors stays behind: a plugin must never see core's raw error text. */
export function toWireError(error: unknown): WireError {
  if (error instanceof SdkError && error.code !== 'internal') {
    return { code: error.code, message: error.message };
  }
  return { code: 'internal', message: hidden };
}

export function fromWireError(wire: unknown): SdkError {
  const { code, message } = (wire ?? {}) as Partial<Record<keyof WireError, unknown>>;
  const known = codes.find((candidate) => candidate === code);
  return known && typeof message === 'string'
    ? new SdkError(known, message)
    : new SdkError('internal', hidden);
}
